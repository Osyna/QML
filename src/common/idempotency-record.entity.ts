import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Stored outcome of a POST sent with an `Idempotency-Key` header. */
@Entity()
@Index(['key', 'method', 'path'], { unique: true })
export class IdempotencyRecord {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 255 })
  key: string;

  @Column({ type: 'varchar', length: 8 })
  method: string;

  @Column({ type: 'varchar', length: 255 })
  path: string;

  /** Body + caller credentials: the same key with another request is rejected. */
  @Column({ type: 'varchar', length: 64 })
  fingerprint: string;

  @Column({ nullable: true })
  statusCode?: number;

  @Column({ type: 'json', nullable: true })
  response?: unknown;

  @Index()
  @CreateDateColumn()
  createdAt: Date;
}
