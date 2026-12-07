type Env = Record<string, string | undefined>;

const isInt = (v: string) => /^\d+$/.test(v);
const isUrl = (v: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol);
  } catch {
    return false;
  }
};

/** Fail at boot, listing every problem, instead of failing on the first request that needs it. */
export function validateEnv(env: Env): Env {
  const problems: string[] = [];
  const check = (key: string, ok: (v: string) => boolean, expected: string) => {
    const v = env[key];
    if (v !== undefined && v !== '' && !ok(v)) problems.push(`${key} must be ${expected}`);
  };
  check('DB_TYPE', (v) => ['sqlite', 'sqljs', 'postgres'].includes(v), 'sqlite, sqljs or postgres');
  for (const key of [
    'PORT',
    'DB_PORT',
    'AI_TIMEOUT_MS',
    'RATE_LIMIT',
    'SESSION_RATE_LIMIT',
    'MAX_ACTIVE_SESSIONS',
    'OUTBOX_POLL_MS',
    'OUTBOX_RETENTION_DAYS',
    'CACHE_TTL_MS',
    'REPORT_MAX_ROWS',
    'CODE_TIMEOUT_MS',
    'CODE_MEMORY_MB',
    'CODE_SANDBOX_CONCURRENCY',
    'MEDIA_MAX_BYTES',
    'ANONYMIZE_AFTER_DAYS',
    'DELETE_AFTER_DAYS',
  ])
    check(key, isInt, 'a non-negative integer');
  for (const key of [
    'WEBHOOK_URL',
    'AI_BASE_URL',
    'XAPI_ENDPOINT',
    'PUBLIC_URL',
    'CODE_RUNNER_URL',
    'S3_ENDPOINT',
  ])
    check(key, isUrl, 'an http(s) URL');
  for (const key of [
    'DB_SYNCHRONIZE',
    'DB_MIGRATIONS_RUN',
    'DB_LOGGING',
    'DB_DROP_SCHEMA',
    'METRICS_PUBLIC',
    'S3_FORCE_PATH_STYLE',
  ])
    check(key, (v) => v === 'true' || v === 'false', 'true or false');
  check('LOG_FORMAT', (v) => v === 'json' || v === 'text', 'json or text');
  check('CODE_SANDBOX', (v) => v === 'local', '"local" (or unset)');
  check('MEDIA_DRIVER', (v) => v === 'local' || v === 's3', 'local or s3');
  check('REDIS_URL', (v) => /^rediss?:\/\//.test(v), 'a redis:// or rediss:// URL');
  if (env.MEDIA_DRIVER === 's3' && !env.S3_BUCKET)
    problems.push('S3_BUCKET is required with MEDIA_DRIVER=s3');
  if (env.CODE_SANDBOX && env.CODE_RUNNER_URL)
    problems.push('Set either CODE_SANDBOX=local or CODE_RUNNER_URL, not both');
  if (env.WEBHOOK_URL && !env.WEBHOOK_SECRET)
    problems.push('WEBHOOK_SECRET is required with WEBHOOK_URL (receivers must verify signatures)');
  // A comma-separated list during rotation: the first signs, all stay valid.
  if (env.WEBHOOK_SECRET && env.WEBHOOK_SECRET.split(',').some((s) => s.trim().length < 16))
    problems.push('every WEBHOOK_SECRET entry must be at least 16 characters');
  if (env.NODE_ENV === 'production' && !env.API_KEY)
    problems.push('API_KEY is required when NODE_ENV=production');
  if (env.NODE_ENV === 'production' && !env.PUBLIC_URL)
    problems.push('PUBLIC_URL is required when NODE_ENV=production (LTI, media, certificates)');
  if (env.NODE_ENV === 'production' && env.DB_DROP_SCHEMA === 'true')
    problems.push('DB_DROP_SCHEMA=true would erase the production database');
  if (env.NODE_ENV === 'production' && env.DB_SYNCHRONIZE === 'true')
    problems.push('DB_SYNCHRONIZE=true is unsafe in production; use migrations');
  if (env.XAPI_ENDPOINT && !env.XAPI_AUTH)
    problems.push('XAPI_AUTH is required with XAPI_ENDPOINT');
  if (problems.length) throw new Error(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  return env;
}
