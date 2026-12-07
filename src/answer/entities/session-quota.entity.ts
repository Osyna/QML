import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'questionnaireId', 'name'])
@Index(['tenantId', 'sessionId', 'name'], { unique: true })
export class SessionQuota extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  questionnaireId: number;

  @Column()
  sessionId: number;

  @Column({ type: 'varchar' })
  name: string;
}
