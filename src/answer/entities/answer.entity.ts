import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { GradeResult, Outcome } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

/** Log of every graded response (sessions, retries and stand-alone checks). */
@Entity()
@Index(['tenantId', 'questionnaireId', 'questionId'])
@Index(['tenantId', 'outcome'])
export class Answer extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  questionId: number;

  @Index()
  @Column({ nullable: true })
  questionnaireId?: number;

  @Index()
  @Column({ nullable: true })
  sessionId?: number;

  @Index()
  @Column({ nullable: true })
  userId?: string;

  /** Normalised response: string, number, option ids, mapping, points... */
  @Column({ type: 'json', nullable: true })
  userAnswer: unknown;

  @Column({ type: 'json', nullable: true })
  validationResult?: GradeResult;

  /** Denormalised for review queues (`outcome=pending`) and analytics. */
  @Column({ type: 'varchar', nullable: true })
  outcome?: Outcome;

  @Column({ type: 'real', nullable: true })
  score?: number;

  @Column({ type: 'json', nullable: true })
  usedHints?: number[];

  @Column({ type: 'real', nullable: true })
  timeSpent?: number;

  @Index()
  @CreateDateColumn()
  submittedAt: Date;
}
