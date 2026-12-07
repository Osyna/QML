import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'sessionId', 'at'])
export class SessionIntegrityEvent extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  sessionId: number;

  @Column({ type: 'varchar' })
  type: string;

  @Column({ type: 'varchar' })
  at: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  detail?: string;
}
