import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { SessionState, SessionStatus } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'questionnaireId', 'userId', 'status'])
export class QuestionnaireSession extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  /** SHA-256 of the respondent secret (x-session-token); the token itself is never stored. */
  @Column({ type: 'varchar', length: 64, select: false })
  tokenHash: string;

  @Index()
  @Column()
  questionnaireId: number;

  @Index()
  @Column({ nullable: true })
  userId?: string;

  /** Integrator context (LMS course id, CRM contact, locale...), echoed in webhooks. */
  @Column({ type: 'json', nullable: true })
  metadata?: Record<string, unknown>;

  /** Immutable questionnaire snapshot the session runs on. */
  @Index()
  @Column()
  versionId: number;

  /** Respondent language for localized questions. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  locale?: string;

  /** Seed of every random draw, so a session can be audited and replayed. */
  @Column()
  seed: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  deviceHash?: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipHash?: string;

  @Column({ type: 'json' })
  state: SessionState;

  /** Unsent answer to the current step, so a respondent can resume on another device. */
  @Column({ type: 'json', nullable: true })
  draft?: { step: number; userAnswer: unknown; savedAt: string } | null;

  @Index()
  @Column({ type: 'varchar' })
  status: SessionStatus;

  @Column({ type: 'real', default: 0 })
  totalScore: number;

  @Column({ type: 'real', default: 0 })
  maxScore: number;

  @Column({ nullable: true })
  passed?: boolean;

  /** Optimistic lock: concurrent writes to the same session fail instead of losing answers. */
  @Column({ default: 0 })
  version: number;

  @CreateDateColumn()
  startedAt: Date;

  @Column({ type: Date, nullable: true })
  completedAt?: Date;
}
