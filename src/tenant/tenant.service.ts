import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { currentTenant, DEFAULT_TENANT, Role } from '../common/request-context';
import { ApiKey } from './entities/api-key.entity';
import { Tenant } from './entities/tenant.entity';
import {
  publishInvalidation,
  startInvalidation,
  stopInvalidation,
  subscribeInvalidation,
} from '../common/redis-invalidation';

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const KEY_CACHE_MS = 60_000;

@Injectable()
export class TenantService implements OnModuleInit, OnApplicationShutdown {
  /** hash -> identity; keeps the hot auth path off the database. */
  private readonly keyCache = new Map<
    string,
    { identity: { keyId: number; tenantId: string; role: Role } | null; at: number }
  >();
  private readonly known = new Set<string>();
  private unsubscribeInvalidation?: () => void;

  constructor(
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    @InjectRepository(ApiKey) private readonly keys: Repository<ApiKey>,
  ) {}

  async onModuleInit(): Promise<void> {
    this.unsubscribeInvalidation = subscribeInvalidation('qml:api-keys', () =>
      this.keyCache.clear(),
    );
    await startInvalidation();
    if (!(await this.tenants.findOne({ where: { id: DEFAULT_TENANT } })))
      await this.tenants.insert({ id: DEFAULT_TENANT, name: 'Default' }).catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    this.unsubscribeInvalidation?.();
    await stopInvalidation();
  }

  /** Identity of an API key, or null when unknown or revoked. */
  async resolveKey(key: string): Promise<{ keyId: number; tenantId: string; role: Role } | null> {
    const hash = sha256(key);
    const cached = this.keyCache.get(hash);
    if (cached && Date.now() - cached.at < KEY_CACHE_MS) return cached.identity;
    const row = await this.keys.findOne({ where: { hash, revokedAt: IsNull() } });
    const identity = row ? { keyId: row.id, tenantId: row.tenantId, role: row.role } : null;
    if (this.keyCache.size > 10_000) this.keyCache.clear();
    this.keyCache.set(hash, { identity, at: Date.now() });
    return identity;
  }

  async exists(id: string): Promise<boolean> {
    if (this.known.has(id)) return true;
    const found = await this.tenants.exist({ where: { id } });
    if (found) this.known.add(id);
    return found;
  }

  list(): Promise<Tenant[]> {
    return this.tenants.find({ order: { createdAt: 'ASC' } });
  }

  async get(id: string): Promise<Tenant> {
    const tenant = await this.tenants
      .createQueryBuilder('t')
      .addSelect('t.webhookSecret')
      .addSelect('t.previousWebhookSecret')
      .where('t.id = :id', { id })
      .getOne();
    if (!tenant) throw new NotFoundException(`Tenant ${id} not found`);
    return tenant;
  }

  /** New tenant with its first admin key (returned once). */
  async create(dto: Pick<Tenant, 'id' | 'name' | 'webhookUrl' | 'webhookSecret'>) {
    if (await this.tenants.exist({ where: { id: dto.id } }))
      throw new ConflictException(`Tenant ${dto.id} already exists`);
    const tenant = await this.tenants.save(this.tenants.create(dto));
    const { key } = await this.createKey({ name: 'admin', role: 'admin' }, tenant.id);
    delete tenant.webhookSecret;
    return { tenant, key };
  }

  async update(
    id: string,
    dto: Partial<
      Pick<
        Tenant,
        'name' | 'webhookUrl' | 'webhookSecret' | 'anonymizeAfterDays' | 'deleteAfterDays'
      >
    >,
  ) {
    await this.get(id);
    await this.tenants.update({ id }, dto);
    const row = await this.get(id);
    delete row.previousWebhookSecret;
    const { webhookSecret, ...tenant } = row;
    return { ...tenant, webhookSecret: webhookSecret ? '***' : undefined };
  }

  async rotateWebhookSecret(id: string) {
    const tenant = await this.get(id);
    const secret = randomBytes(32).toString('base64url');
    await this.tenants.update(id, {
      webhookSecret: secret,
      previousWebhookSecret: tenant.webhookSecret ?? null,
      previousSecretExpiresAt: tenant.webhookSecret
        ? new Date(Date.now() + 24 * 60 * 60 * 1000)
        : null,
    });
    return { secret };
  }

  async createKey(dto: { name: string; role: Role }, tenantId = currentTenant()) {
    const key = `qml_${randomBytes(24).toString('base64url')}`;
    const row = await this.keys.save(
      this.keys.create({ ...dto, tenantId, hash: sha256(key), prefix: key.slice(0, 10) }),
    );
    delete row.hash;
    return { ...row, key };
  }

  listKeys(): Promise<ApiKey[]> {
    return this.keys.find({ where: { tenantId: currentTenant() }, order: { id: 'ASC' } });
  }

  async revokeKey(id: number): Promise<void> {
    const res = await this.keys.update(
      { id, tenantId: currentTenant(), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (!res.affected) throw new NotFoundException(`API key ${id} not found`);
    this.keyCache.clear();
    await publishInvalidation('qml:api-keys');
  }
}
