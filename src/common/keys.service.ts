import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Injectable,
  Logger,
  OnModuleDestroy,
  NotFoundException,
  OnModuleInit,
  Param,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  KeyObject,
  randomUUID,
} from 'crypto';
import { Repository } from 'typeorm';
import { KeyUse, SigningKey } from './signing-key.entity';
import { Public, RootOnly } from './api-key.guard';
import { publishInvalidation, subscribeInvalidation } from './redis-invalidation';

const ENV: Record<KeyUse, string> = { RS256: 'SIGNING_KEY_RSA', EdDSA: 'SIGNING_KEY_ED25519' };

/**
 * One RS256 and one EdDSA key. Production should pass PEMs through SIGNING_KEY_RSA /
 * SIGNING_KEY_ED25519; otherwise keys are generated on first boot and kept in the database.
 */
@Injectable()
export class KeysService implements OnModuleInit, OnModuleDestroy {
  private readonly keys = new Map<KeyUse, { kid: string; key: KeyObject }>();
  private readonly publicKeys = new Map<
    string,
    { alg: KeyUse; key: KeyObject; status: 'active' | 'retired'; pinned: boolean }
  >();
  private readonly logger = new Logger(KeysService.name);
  private unsubscribe?: () => void;
  private refreshedAt = 0;
  private refreshing?: Promise<void>;

  constructor(@InjectRepository(SigningKey) private readonly rows: Repository<SigningKey>) {}

  async onModuleInit(): Promise<void> {
    await this.reload();
    this.unsubscribe = subscribeInvalidation('qml:keys', () => {
      void this.reload().catch((error) => this.logger.error(error));
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  private async reload(force = false): Promise<void> {
    if (force && this.refreshing) await this.refreshing;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        for (const alg of ['RS256', 'EdDSA'] as KeyUse[]) this.keys.set(alg, await this.load(alg));
        await this.refreshPublicKeys();
        this.refreshedAt = Date.now();
      })().finally(() => {
        this.refreshing = undefined;
      });
    }
    return this.refreshing;
  }

  private refreshIfStale(): void {
    if (Date.now() - this.refreshedAt >= 60_000)
      void this.reload().catch((error) => this.logger.error(error));
  }

  async publicKey(kid: string, alg: KeyUse): Promise<Record<string, unknown> | undefined> {
    let key = this.jwks().keys.find((item) => item.kid === kid && item.alg === alg);
    if (!key) {
      await this.reload(true);
      key = this.jwks().keys.find((item) => item.kid === kid && item.alg === alg);
    }
    return key;
  }

  private async load(alg: KeyUse): Promise<{ kid: string; key: KeyObject }> {
    const pem = process.env[ENV[alg]];
    if (pem) {
      const key = createPrivateKey(pem.replace(/\\n/g, '\n'));
      return { kid: `${alg.toLowerCase()}-${thumbprint(key)}`, key };
    }
    const find = () =>
      this.rows
        .createQueryBuilder('k')
        .addSelect('k.privatePem')
        .where('k.alg = :alg', { alg })
        .andWhere('k.status = :status', { status: 'active' })
        .orderBy('k.createdAt', 'ASC')
        .getOne();
    let row = await find();
    if (!row) {
      const { privateKey } =
        alg === 'RS256'
          ? generateKeyPairSync('rsa', { modulusLength: 2048 })
          : generateKeyPairSync('ed25519');
      await this.rows
        .insert({
          kid: `${alg.toLowerCase()}-${randomUUID()}`,
          alg,
          privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
        })
        .catch(() => undefined); // another instance generated it first
      row = await find();
    }
    return { kid: row.kid, key: createPrivateKey(row.privatePem) };
  }

  signing(alg: KeyUse): { kid: string; key: KeyObject } {
    this.refreshIfStale();
    return this.keys.get(alg);
  }

  private async refreshPublicKeys(): Promise<void> {
    const rows = await this.rows.createQueryBuilder('k').addSelect('k.privatePem').getMany();
    this.publicKeys.clear();
    for (const row of rows)
      this.publicKeys.set(row.kid, {
        alg: row.alg,
        key: createPrivateKey(row.privatePem),
        status: row.status,
        pinned: false,
      });
    for (const alg of ['RS256', 'EdDSA'] as KeyUse[]) {
      if (process.env[ENV[alg]]) {
        const { kid, key } = this.keys.get(alg);
        this.publicKeys.set(kid, { alg, key, status: 'active', pinned: true });
      }
    }
  }

  async rotate() {
    const generated = (['RS256', 'EdDSA'] as KeyUse[]).map((alg) => {
      const { privateKey } =
        alg === 'RS256'
          ? generateKeyPairSync('rsa', { modulusLength: 2048 })
          : generateKeyPairSync('ed25519');
      return {
        kid: `${alg.toLowerCase()}-${randomUUID()}`,
        alg,
        status: 'active' as const,
        privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
      };
    });
    await this.rows.manager.transaction(async (m) => {
      for (const row of generated) {
        if (process.env[ENV[row.alg]]) continue;
        await m.update(SigningKey, { alg: row.alg, status: 'active' }, { status: 'retired' });
        await m.insert(SigningKey, row);
      }
    });
    await this.reload(true);
    await publishInvalidation('qml:keys');
    return this.list();
  }

  list() {
    return [...this.publicKeys].map(([kid, { alg, status, pinned }]) => ({
      kid,
      alg,
      status,
      pinned,
    }));
  }

  async revoke(kid: string): Promise<void> {
    const entry = this.publicKeys.get(kid);
    if (!entry) throw new NotFoundException('Signing key not found');
    if (entry.pinned || entry.status === 'active')
      throw new BadRequestException('Only retired keys can be revoked');
    await this.rows.delete({ kid, status: 'retired' });
    await this.reload(true);
    await publishInvalidation('qml:keys');
  }

  /** Public keys as a JWK Set (/.well-known/jwks.json). */
  jwks() {
    this.refreshIfStale();
    return {
      keys: [...this.publicKeys.entries()].map(([kid, { alg, key }]) => ({
        ...(createPublicKey(key).export({ format: 'jwk' }) as object),
        kid,
        alg,
        use: 'sig',
      })),
    };
  }
}

const thumbprint = (key: KeyObject) =>
  Buffer.from(JSON.stringify(createPublicKey(key).export({ format: 'jwk' })))
    .toString('base64url')
    .slice(0, 16);

@ApiExcludeController()
@Public()
@Controller('.well-known')
export class JwksController {
  constructor(private readonly keys: KeysService) {}

  @Get('jwks.json')
  jwks() {
    return this.keys.jwks();
  }
}

@ApiExcludeController()
@RootOnly()
@Controller('signing-keys')
export class SigningKeysController {
  constructor(private readonly keys: KeysService) {}

  @Get()
  list() {
    return this.keys.list();
  }

  @Post('rotate')
  rotate() {
    return this.keys.rotate();
  }

  @Delete(':kid')
  revoke(@Param('kid') kid: string) {
    return this.keys.revoke(kid);
  }
}
