import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity()
export class LtiNonce {
  @PrimaryColumn({ type: 'varchar', length: 255 })
  nonce: string;

  @Index()
  @Column({ type: Date })
  expiresAt: Date;
}
