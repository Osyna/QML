import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { Role } from '../../common/request-context';

/** Tenant API key; only its SHA-256 is stored, the key itself is shown once at creation. */
@Entity()
export class ApiKey {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'varchar', length: 64 })
  tenantId: string;

  @Column()
  name: string;

  @Column({ type: 'varchar', length: 16 })
  role: Role;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64, select: false })
  hash: string;

  /** First characters of the key, to recognise it in listings. */
  @Column({ type: 'varchar', length: 16 })
  prefix: string;

  @CreateDateColumn()
  createdAt: Date;

  @Column({ type: Date, nullable: true })
  revokedAt?: Date;
}
