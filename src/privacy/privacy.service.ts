import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull, LessThan, MoreThan, Not } from 'typeorm';
import { Answer } from '../answer/entities/answer.entity';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { OutboxEvent } from '../integrations/outbox/outbox-event.entity';
import { Tenant } from '../tenant/entities/tenant.entity';

export type UserEraser = (
  manager: EntityManager,
  tenantId: string,
  userId: string,
) => Promise<number>;

@Injectable()
export class PrivacyService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly erasers = new Map<string, UserEraser>();
  private readonly purgers = new Map<
    string,
    (m: EntityManager, tenantId: string, sessionIds: number[]) => Promise<number>
  >();
  private readonly logger = new Logger(PrivacyService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: DataSource) {}

  registerEraser(name: string, eraser: UserEraser): void {
    if (this.erasers.has(name)) throw new Error(`Duplicate eraser ${name}`);
    this.erasers.set(name, eraser);
  }

  registerSessionPurger(
    name: string,
    purger: (m: EntityManager, tenantId: string, sessionIds: number[]) => Promise<number>,
  ): void {
    if (this.purgers.has(name)) throw new Error(`Duplicate session purger ${name}`);
    this.purgers.set(name, purger);
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(
      () => void this.retention().catch((err) => this.logger.error(err)),
      86_400_000,
    );
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async erase(tenantId: string, userId: string): Promise<Record<string, number>> {
    return this.db.transaction(async (m) => {
      const sessions = await m.find(QuestionnaireSession, {
        where: { tenantId, userId },
        select: ['id'],
      });
      const ids = new Set(sessions.map((s) => s.id));
      const counts: Record<string, number> = { outbox: 0 };
      let cursor = 0;
      for (;;) {
        const events = await m.find(OutboxEvent, {
          where: { tenantId, id: MoreThan(cursor) },
          order: { id: 'ASC' },
          take: 100,
        });
        if (!events.length) break;
        cursor = events[events.length - 1].id;
        const eventIds = events
          .filter((event) => {
            const data = event.payload.data as Record<string, unknown> | undefined;
            return data && (ids.has(Number(data.sessionId)) || data.userId === userId);
          })
          .map((event) => event.id);
        if (eventIds.length)
          counts.outbox +=
            (await m.delete(OutboxEvent, { tenantId, id: In(eventIds) })).affected ?? 0;
      }
      counts.standaloneAnswers =
        (await m.delete(Answer, { tenantId, userId, sessionId: IsNull() })).affected ?? 0;
      for (const [name, erase] of this.erasers) counts[name] = await erase(m, tenantId, userId);
      return counts;
    });
  }

  async export(tenantId: string, userId: string) {
    const sessions = await this.db
      .getRepository(QuestionnaireSession)
      .find({ where: { tenantId, userId } });
    const answers = await this.db.getRepository(Answer).find({ where: { tenantId, userId } });
    return { sessions, answers };
  }

  async retention(): Promise<void> {
    const tenants = await this.db.getRepository(Tenant).find();
    for (const tenant of tenants) {
      const anonymize = tenant.anonymizeAfterDays ?? days('ANONYMIZE_AFTER_DAYS');
      const remove = tenant.deleteAfterDays ?? days('DELETE_AFTER_DAYS');
      if (remove != null) await this.applyRetention(tenant.id, remove, true);
      if (anonymize != null) await this.applyRetention(tenant.id, anonymize, false);
    }
  }

  private async applyRetention(tenantId: string, age: number, remove: boolean): Promise<void> {
    const before = new Date(Date.now() - age * 86_400_000);
    for (;;) {
      const changed = await this.db.transaction(async (m) => {
        const query = m
          .getRepository(QuestionnaireSession)
          .createQueryBuilder('s')
          .where('s.tenantId = :tenantId AND s.status = :status AND s.completedAt < :before', {
            tenantId,
            status: 'completed',
            before,
          });
        if (!remove)
          query.andWhere(
            '(s.userId IS NOT NULL OR s.metadata IS NOT NULL OR s.deviceHash IS NOT NULL OR s.ipHash IS NOT NULL)',
          );
        const sessions = await query.orderBy('s.id', 'ASC').take(100).getMany();
        if (!sessions.length) return 0;
        const ids = sessions.map((s) => s.id);
        if (remove) {
          for (const purge of this.purgers.values()) await purge(m, tenantId, ids);
          await m.delete(Answer, { tenantId, sessionId: In(ids) });
          await m.delete(QuestionnaireSession, { tenantId, id: In(ids) });
        } else {
          await m
            .createQueryBuilder()
            .update(Answer)
            .set({ userId: () => 'NULL' })
            .where('tenantId = :tenantId AND sessionId IN (:...ids)', { tenantId, ids })
            .execute();
          for (const session of sessions) {
            const state = { ...session.state, metadata: undefined };
            await m
              .createQueryBuilder()
              .update(QuestionnaireSession)
              .set({
                userId: () => 'NULL',
                metadata: () => 'NULL',
                deviceHash: () => 'NULL',
                ipHash: () => 'NULL',
                state,
              })
              .where('tenantId = :tenantId AND id = :id', { tenantId, id: session.id })
              .execute();
          }
        }
        return sessions.length;
      });
      if (changed < 100) break;
    }
    if (!remove) {
      for (;;) {
        const answers = await this.db.getRepository(Answer).find({
          where: {
            tenantId,
            sessionId: IsNull(),
            userId: Not(IsNull()),
            submittedAt: LessThan(before),
          },
          select: ['id'],
          take: 100,
        });
        if (!answers.length) break;
        await this.db
          .createQueryBuilder()
          .update(Answer)
          .set({ userId: () => 'NULL' })
          .where('tenantId = :tenantId AND id IN (:...ids)', {
            tenantId,
            ids: answers.map((a) => a.id),
          })
          .execute();
      }
    }
  }
}

function days(key: string): number | undefined {
  const value = process.env[key];
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
