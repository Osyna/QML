import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../common/tenant-scoped';

@Entity()
@Index(['tenantId', 'userId'])
export class MediaObject extends TenantScoped {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer', nullable: true })
  sessionId?: number;

  @Column({ type: 'varchar', nullable: true })
  userId?: string;

  @Column({ type: 'varchar', unique: true })
  key: string;

  @Column({ type: 'varchar' })
  mimeType: string;

  @Column({ type: 'integer' })
  size: number;

  @Column({ type: 'varchar', default: 'pending' })
  status: 'pending' | 'uploaded' | 'tampered' | 'deleting';

  @Column({ type: 'varchar', nullable: true })
  etag?: string;

  @Column({ type: Date, nullable: true })
  deletedAt?: Date;

  @CreateDateColumn()
  createdAt: Date;
}
