import { BeforeInsert, Column, Index } from 'typeorm';
import { currentTenant } from './request-context';

/** Column + insert hook shared by every tenant-owned entity. */
export abstract class TenantScoped {
  @Index()
  @Column({ type: 'varchar', length: 64 })
  tenantId: string;

  @BeforeInsert()
  assignTenant(): void {
    this.tenantId ??= currentTenant();
  }
}
