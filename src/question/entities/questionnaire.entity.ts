import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Difficulty, PathNode, QuestionnaireType } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

export type QuestionnaireStatus = 'draft' | 'published' | 'archived';
export type AttemptScoring = 'best' | 'last' | 'average';

@Entity()
export class Questionnaire extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ type: 'json', nullable: true })
  tags?: string[];

  @Column({ type: 'varchar' })
  type: QuestionnaireType;

  @Column({ nullable: true })
  maxQuestions?: number;

  @Column({ type: 'json', nullable: true })
  pool?: PathNode[];

  @Column({ nullable: true })
  version?: string;

  @Column({ type: 'varchar', nullable: true })
  difficulty?: Difficulty;

  @Column({ nullable: true })
  category?: string;

  @Column({ nullable: true })
  timeLimit?: number;

  @Column({ type: 'real', nullable: true })
  points?: number;

  @Column({ type: 'real', nullable: true })
  passPercentage?: number;

  @Column({ type: 'real', nullable: true })
  passPoints?: number;

  @Column({ type: 'text', nullable: true })
  passText?: string;

  @Column({ type: 'text', nullable: true })
  failText?: string;

  @Column({ nullable: true, default: true })
  showResult?: boolean;

  @Column({ nullable: true, default: true })
  showFeedback?: boolean;

  @Column({ type: 'text', nullable: true })
  feedback?: string;

  @Column({ nullable: true, default: false })
  showDifficulty?: boolean;

  @Column({ nullable: true, default: false })
  showCategory?: boolean;

  @Column({ nullable: true, default: false })
  showTags?: boolean;

  @Column({ nullable: true, default: true })
  showTimeLimit?: boolean;

  @Column({ nullable: true, default: false })
  showTime?: boolean;

  @Column({ nullable: true, default: true })
  showPoints?: boolean;

  @Column({ nullable: true, default: true })
  showScore?: boolean;

  @Column({ nullable: true, default: false })
  showPassPercentage?: boolean;

  @Column({ nullable: true, default: false })
  showPassPoints?: boolean;

  /** Only published questionnaires accept new respondents (staff may preview drafts). */
  @Column({ type: 'varchar', length: 16, default: 'published' })
  status: QuestionnaireStatus;

  /** Availability window; running sessions end at `closesAt`. */
  @Column({ type: Date, nullable: true })
  opensAt?: Date;

  @Column({ type: Date, nullable: true })
  closesAt?: Date;

  /** Attempts per user (needs a userId), minimum seconds between them, and how they combine. */
  @Column({ nullable: true })
  maxAttempts?: number;

  @Column({ nullable: true })
  retakeDelay?: number;

  @Column({ type: 'varchar', length: 16, nullable: true })
  attemptScoring?: AttemptScoring;

  @Column({ type: 'json', nullable: true })
  quotas?: { name: string; when?: string; limit: number }[];

  @Column({ type: 'json', nullable: true })
  proctoring?: { recordEvents?: boolean; lockDevice?: boolean; lockIp?: boolean };

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
