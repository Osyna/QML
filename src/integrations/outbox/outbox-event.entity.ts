import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type OutboxStatus = 'pending' | 'delivered' | 'dead';

/**
 * Transactional outbox: events are written in the same transaction as the change they
 * describe, then delivered (webhook, xAPI, LTI grades) with retries by a background worker.
 */
@Entity()
@Index(['status', 'nextAttemptAt'])
export class OutboxEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 64 })
  tenantId: string;

  /** Delivery channel: webhook, xapi, lti... */
  @Column({ type: 'varchar', length: 32 })
  target: string;

  @Column({ type: 'varchar', length: 64 })
  event: string;

  /** Unique id receivers use to deduplicate (x-qml-delivery). */
  @Column({ type: 'varchar', length: 36 })
  delivery: string;

  @Column({ type: 'json' })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: OutboxStatus;

  @Column({ default: 0 })
  attempts: number;

  @Column({ type: Date })
  nextAttemptAt: Date;

  /** Claim lease: several API instances can run the worker safely. */
  @Column({ type: Date, nullable: true })
  lockedUntil?: Date | null;

  @Column({ type: 'text', nullable: true })
  lastError?: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @Column({ type: Date, nullable: true })
  deliveredAt?: Date | null;
}
