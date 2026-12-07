import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { TenantService } from '../tenant/tenant.service';
import { DEFAULT_TENANT, requestContext, Role, ROLES } from './request-context';

const PUBLIC = 'qml:public';
const ROLE = 'qml:role';
const ROOT = 'qml:root';

/** Respondent-facing route: reachable without an API key (sessions use their own token). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Minimum role; defaults: `viewer` for GET, `author` for writes. */
export const Roles = (role: Role) => SetMetadata(ROLE, role);
/** Only the operator holding the env API_KEY (tenant management). */
export const RootOnly = () => SetMetadata(ROOT, true);

/** True when the current request carries a valid staff API key (any role). */
export const isStaff = (): boolean => !!requestContext()?.role;

const sameSecret = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Resolves `x-api-key` to a tenant and role and enforces route roles.
 * - env API_KEY: root operator, acts on `x-tenant-id` (default tenant);
 * - tenant keys (POST /keys): their tenant and role;
 * - no API_KEY configured and no key sent: open development mode (default tenant admin).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly tenants: TenantService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const meta = <T>(key: string) =>
      this.reflector.getAllAndOverride<T>(key, [context.getHandler(), context.getClass()]);
    const ctx = requestContext();
    const given = request.headers['x-api-key'];
    const rootKey = this.config.get<string>('API_KEY');

    if (typeof given === 'string' && given) {
      if (rootKey && sameSecret(given, rootKey)) {
        const tenant = request.headers['x-tenant-id'];
        const tenantId = typeof tenant === 'string' && tenant ? tenant : DEFAULT_TENANT;
        if (!(await this.tenants.exists(tenantId)))
          throw new UnauthorizedException(`Unknown tenant ${tenantId}`);
        Object.assign(ctx, { tenantId, role: 'admin', root: true });
      } else {
        const identity = await this.tenants.resolveKey(given);
        if (!identity) throw new UnauthorizedException('Invalid x-api-key header');
        Object.assign(ctx, identity);
      }
    } else if (!rootKey) {
      Object.assign(ctx, { role: 'admin', root: true });
    }

    if (meta<boolean>(PUBLIC)) return true;
    if (!ctx.role) throw new UnauthorizedException('Missing x-api-key header');
    if (meta<boolean>(ROOT) && !ctx.root)
      throw new ForbiddenException('Only the operator API_KEY may do this');
    const required = meta<Role>(ROLE) ?? (request.method === 'GET' ? 'viewer' : 'author');
    if (ROLES.indexOf(ctx.role) < ROLES.indexOf(required))
      throw new ForbiddenException(`Requires the ${required} role`);
    return true;
  }
}
