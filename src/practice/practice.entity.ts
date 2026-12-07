import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../common/tenant-scoped';
import { PracticeState } from '../core/practice';

@Entity()
@Index(['tenantId', 'userId', 'due'])
@Index(['tenantId', 'userId', 'questionId', 'deck'], { unique: true })
export class PracticeCard extends TenantScoped implements PracticeState {
  @PrimaryGeneratedColumn() id: number;
  @Column() userId: string;
  @Column() questionId: number;
  @Column({ default: 0 }) deck: number;
  @Column({ type: Date }) due: Date;
  @Column({ type: 'real', default: 0 }) interval: number;
  @Column({ type: 'real', default: 2.5 }) ease: number;
  @Column({ default: 0 }) reps: number;
  @Column({ default: 0 }) lapses: number;
  @Column({ type: Date, nullable: true }) lastReview: Date | null;
  @Column() seed: number;
}

@Entity()
@Index(['tenantId', 'userId'], { unique: true })
export class PracticeSync extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() userId: string;
  @Column({ default: 0 }) lastAnswerId: number;
}
