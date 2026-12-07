import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../common/tenant-scoped';

export interface PeerPolicy {
  enabled: boolean;
  reviewsPerRespondent: number;
  minCompletedSessions: number;
}

@Entity()
@Index(['tenantId', 'questionnaireId'], { unique: true })
export class ModerationPolicy extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() questionnaireId: number;
  @Column() graders: number;
  @Column({ type: 'json' }) disagreement: number | { percent: number };
  @Column() blind: boolean;
  @Column({ type: 'json' }) peer: PeerPolicy;
}

@Entity()
@Index(['tenantId', 'answerId', 'grader'], { unique: true })
export class ModerationGrade extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() answerId: number;
  @Column() grader: string;
  @Column({ type: 'real' }) score: number;
  @Column({ type: 'json', nullable: true }) criteria?: Record<string, number>;
  @Column({ type: 'text', nullable: true }) feedback?: string;
  @Column({ nullable: true }) peerSessionId?: number;
}

@Entity()
@Index(['tenantId', 'answerId', 'sessionId'], { unique: true })
@Index(['tenantId', 'answerId', 'slot'], { unique: true })
export class PeerAssignment extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() answerId: number;
  @Column() slot: number;
  @Column() sessionId: number;
  @Column({ default: false }) submitted: boolean;
}

@Entity()
@Index(['tenantId', 'answerId'], { unique: true })
export class ModerationDispute extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() answerId: number;
  @Column({ default: false }) resolved: boolean;
}

@Entity()
@Index(['tenantId', 'answerId'], { unique: true })
export class ModerationState extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() answerId: number;
  @Column({ default: 0 }) version: number;
  @Column({ default: 'grading' }) state: string;
}
