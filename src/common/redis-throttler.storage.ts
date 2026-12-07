import { ThrottlerStorage } from '@nestjs/throttler';
import Redis from 'ioredis';

const SCRIPT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local blocked = redis.call('PTTL', blockKey)
local hits = tonumber(redis.call('GET', hitsKey) or '0')
if blocked > 0 then
  return {hits, math.max(redis.call('PTTL', hitsKey), 0), 1, blocked}
end
hits = redis.call('INCR', hitsKey)
if hits == 1 then redis.call('PEXPIRE', hitsKey, ARGV[1]) end
local ttl = redis.call('PTTL', hitsKey)
if hits > tonumber(ARGV[2]) then
  redis.call('PSETEX', blockKey, ARGV[3], '1')
  return {hits, ttl, 1, tonumber(ARGV[3])}
end
return {hits, ttl, 0, 0}
`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly redis: Redis;
  private users = 0;
  private closing?: Promise<void>;

  constructor(url: string) {
    this.redis = new Redis(url);
  }

  onModuleInit(): void {
    this.users++;
  }

  async increment(key: string, ttl: number, limit: number, blockDuration: number, name: string) {
    const prefix = `qml:throttle:${name}:${key}`;
    const [totalHits, remaining, blocked, blockRemaining] = (await this.redis.eval(
      SCRIPT,
      2,
      `${prefix}:hits`,
      `${prefix}:block`,
      ttl,
      limit,
      blockDuration,
    )) as number[];
    return {
      totalHits,
      timeToExpire: Math.ceil(remaining / 1000),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockRemaining / 1000),
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.users > 0 && --this.users > 0) return;
    this.closing ??= this.redis.quit().then(() => {
      this.redis.disconnect();
    });
    await this.closing;
  }
}
