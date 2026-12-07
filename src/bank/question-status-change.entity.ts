import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'questionId'])
export class QuestionStatusChange extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  questionId: number;

  @Column({ type: 'varchar' })
  fromStatus: string;

  @Column({ type: 'varchar' })
  toStatus: string;

  @Column({ nullable: true })
  keyId?: number;

  @Column({ type: 'text', nullable: true })
  note?: string;

  @CreateDateColumn()
  createdAt: Date;
}
