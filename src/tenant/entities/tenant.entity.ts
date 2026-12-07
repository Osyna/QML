import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** Isolated workspace: every authoring and response row belongs to one tenant. */
@Entity()
export class Tenant {
  /** Slug, e.g. "acme". */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Column()
  name: string;

  /** Per-tenant webhook receiver; falls back to WEBHOOK_URL. */
  @Column({ type: 'varchar', nullable: true })
  webhookUrl?: string;

  @Column({ type: 'varchar', nullable: true, select: false })
  webhookSecret?: string;

  @Column({ type: 'varchar', nullable: true, select: false })
  previousWebhookSecret?: string | null;

  @Column({ type: Date, nullable: true })
  previousSecretExpiresAt?: Date | null;

  @Column({ type: 'int', nullable: true })
  anonymizeAfterDays?: number | null;

  @Column({ type: 'int', nullable: true })
  deleteAfterDays?: number | null;

  @CreateDateColumn()
  createdAt: Date;
}
