import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { StepRecord } from '../../core';
import { TenantScoped } from '../../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'sessionId', 'position'], { unique: true })
export class SessionStep extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  sessionId: number;

  @Column()
  position: number;

  @Column({ type: 'json' })
  record: StepRecord;
}
