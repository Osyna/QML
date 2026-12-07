import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';

export type Role = 'viewer' | 'reviewer' | 'author' | 'admin';
export const ROLES: Role[] = ['viewer', 'reviewer', 'author', 'admin'];

export const DEFAULT_TENANT = 'default';

/** Per-request facts every layer may need (logs, tenant scoping) without threading them through calls. */
export interface RequestContext {
  requestId: string;
  tenantId: string;
  /** Undefined for anonymous (respondent) requests. */
  role?: Role;
  /** Env API_KEY holder: may manage tenants. */
  root?: boolean;
  /** Id of the tenant API key used (absent for the operator key): identifies staff reviewers. */
  keyId?: number;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = (): RequestContext | undefined => storage.getStore();

/** Tenant of the current request; background jobs must pass tenants explicitly. */
export const currentTenant = (): string => storage.getStore()?.tenantId ?? DEFAULT_TENANT;

/**
 * Public routes address rows by id (questionnaire, session); run the rest of the request in
 * that row's tenant. Returns false when a tenant key reaches into another tenant.
 */
export function adoptTenant(tenantId: string): boolean {
  const ctx = storage.getStore();
  if (!ctx) return true;
  if (ctx.role && !ctx.root && ctx.tenantId !== tenantId) return false;
  ctx.tenantId = tenantId;
  return true;
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const given = req.headers['x-request-id'];
  const requestId =
    typeof given === 'string' && /^[\w.:-]{1,128}$/.test(given) ? given : randomUUID();
  res.setHeader('x-request-id', requestId);
  storage.run({ requestId, tenantId: DEFAULT_TENANT }, next);
}
