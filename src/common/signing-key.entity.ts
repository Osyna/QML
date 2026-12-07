import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

export type KeyUse = 'RS256' | 'EdDSA';

/** Server signing keys (LTI client assertions, certificates), created once and shared by instances. */
@Entity()
export class SigningKey {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  kid: string;

  @Column({ type: 'varchar', length: 16 })
  alg: KeyUse;

  @Column({ type: 'varchar', length: 16, default: 'active' })
  status: 'active' | 'retired';

  @Column({ type: 'text', select: false })
  privatePem: string;

  @CreateDateColumn()
  createdAt: Date;
}
