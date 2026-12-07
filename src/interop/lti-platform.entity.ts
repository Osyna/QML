import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TenantScoped } from '../common/tenant-scoped';

@Entity()
@Index(['issuer', 'clientId'], { unique: true })
export class LtiPlatform extends TenantScoped {
  @PrimaryGeneratedColumn() id: number;
  @Column() issuer: string;
  @Column() clientId: string;
  @Column() authLoginUrl: string;
  @Column() authTokenUrl: string;
  @Column() jwksUrl: string;
  @Column({ type: 'json' }) deploymentIds: string[];
  @Column({ type: 'integer', nullable: true }) defaultQuestionnaireId?: number;
}
