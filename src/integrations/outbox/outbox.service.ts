import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { EntityManager, IsNull, LessThan, LessThanOrEqual, Or, Repository } from 'typeorm';
import { currentTenant } from '../../common/request-context';
import { deliveries } from '../../common/metrics';
import { OutboxEvent, OutboxStatus } from './outbox-event.entity';

export type QmlEvent = 'session.completed' | 'answer.reviewed';

/** A delivery channel. Throw to retry later; throw PermanentDeliveryError to give up. */
export interface OutboxTarget {
  name: string;
  accepts(
    event: QmlEvent,
    tenantId: string,
    data: any,
    manager: EntityManager,
  ): boolean | Promise<boolean>;
  deliver(row: OutboxEvent): Promise<void>;
}

export class PermanentDeliveryError extends Error {}

/** Delay before each retry; the event is dead after the last one. */
const BACKOFF_MS = [5_000, 30_000, 120_000, 600_000, 3_600_000, 21_600_000, 86_400_000];
const LEASE_MS = 60_000;
const BATCH = 20;

@Injectable()
export class OutboxService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxService.name);
  private readonly targets = new Map<string, OutboxTarget>();
  private timer?: NodeJS.Timeout;
  private draining?: Promise<void>;
  private stopped = false;
  private cleanedAt = 0;

  constructor(
    @InjectRepository(OutboxEvent) private readonly events: Repository<OutboxEvent>,
    private readonly config: ConfigService,
  ) {}

  register(target: OutboxTarget): void {
    this.targets.set(target.name, target);
  }

  /** Queue `event` for every interested target, inside the caller's transaction. */
  async emit(m: EntityManager, event: QmlEvent, data: unknown, tenantId = currentTenant()) {
    for (const target of this.targets.values()) {
      if (!(await target.accepts(event, tenantId, data, m))) continue;
      await m.insert(OutboxEvent, {
        tenantId,
        target: target.name,
        event,
        delivery: randomUUID(),
        payload: { event, createdAt: new Date().toISOString(), data },
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
      });
    }
    // Usually committed by then; the poll loop catches the rest.
    setTimeout(() => this.kick(), 25).unref();
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.kick(), Number(this.config.get('OUTBOX_POLL_MS', 1000)));
    this.timer.unref();
  }

  /** Graceful shutdown: stop polling and let in-flight deliveries finish. */
  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.draining;
  }

  kick(): void {
    if (this.stopped || this.draining) return;
    this.draining = this.drain()
      .catch((e) => this.logger.error(`Outbox drain failed: ${e.message}`))
      .finally(() => (this.draining = undefined));
  }

  list(status: OutboxStatus | undefined, limit = 100) {
    return this.events.find({
      where: { tenantId: currentTenant(), ...(status && { status }) },
      order: { id: 'DESC' },
      take: limit,
    });
  }

  /** Re-queue a dead (or pending) event now. */
  async retry(id: number): Promise<OutboxEvent> {
    const row = await this.events.findOne({ where: { id, tenantId: currentTenant() } });
    if (!row) throw new NotFoundException(`Outbox event ${id} not found`);
    if (row.status !== 'delivered') {
      await this.events.update(id, { status: 'pending', nextAttemptAt: new Date() });
      this.kick();
    }
    return this.events.findOneBy({ id });
  }

  private async drain(): Promise<void> {
    if (Date.now() - this.cleanedAt > 3_600_000) {
      this.cleanedAt = Date.now();
      const days = Number(this.config.get('OUTBOX_RETENTION_DAYS', 7));
      await this.events.delete({
        status: 'delivered',
        deliveredAt: LessThan(new Date(Date.now() - days * 86_400_000)),
      });
    }
    while (!this.stopped) {
      const now = new Date();
      const due = await this.events.find({
        where: {
          status: 'pending',
          nextAttemptAt: LessThanOrEqual(now),
          lockedUntil: Or(IsNull(), LessThan(now)),
        },
        order: { id: 'ASC' },
        take: BATCH,
      });
      if (!due.length) return;
      await Promise.all(due.map((row) => this.attempt(row, now)));
    }
  }

  private async attempt(row: OutboxEvent, now: Date): Promise<void> {
    const claimed = await this.events.update(
      { id: row.id, status: 'pending', lockedUntil: Or(IsNull(), LessThan(now)) },
      { lockedUntil: new Date(now.getTime() + LEASE_MS) },
    );
    if (!claimed.affected) return; // another instance took it
    const target = this.targets.get(row.target);
    const attempts = row.attempts + 1;
    try {
      if (!target) throw new PermanentDeliveryError(`No outbox target "${row.target}"`);
      await target.deliver(row);
      await this.events.update(row.id, {
        status: 'delivered',
        attempts,
        deliveredAt: new Date(),
        lockedUntil: null,
        lastError: null,
      });
      deliveries.inc({ target: row.target, result: 'delivered' });
    } catch (e) {
      const message = String((e as Error).message).slice(0, 1000);
      const delay = BACKOFF_MS[attempts - 1];
      const dead = e instanceof PermanentDeliveryError || delay === undefined;
      await this.events.update(row.id, {
        status: dead ? 'dead' : 'pending',
        attempts,
        lockedUntil: null,
        lastError: message,
        nextAttemptAt: new Date(Date.now() + (delay ?? 0)),
      });
      deliveries.inc({ target: row.target, result: dead ? 'dead' : 'retry' });
      if (dead) this.logger.warn(`${row.target} ${row.event} ${row.delivery} is dead: ${message}`);
    }
  }
}
