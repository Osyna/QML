import Redis from 'ioredis';

const listeners = new Map<string, Set<() => void>>();
let publisher: Redis | undefined;
let subscriber: Redis | undefined;
let users = 0;

export async function startInvalidation(): Promise<void> {
  users++;
  if (!process.env.REDIS_URL || subscriber) return;
  publisher = new Redis(process.env.REDIS_URL);
  subscriber = new Redis(process.env.REDIS_URL);
  subscriber.on('message', (name) => listeners.get(name)?.forEach((fn) => fn()));
  if (listeners.size) await subscriber.subscribe(...listeners.keys());
}

export async function stopInvalidation(): Promise<void> {
  if (--users > 0) return;
  const connections = [publisher, subscriber];
  publisher = undefined;
  subscriber = undefined;
  await Promise.all(
    connections.map(async (connection) => {
      if (!connection) return;
      await connection.quit();
      connection.disconnect();
    }),
  );
}

export function subscribeInvalidation(channel: string, listener: () => void): () => void {
  let set = listeners.get(channel);
  if (!set) {
    set = new Set();
    listeners.set(channel, set);
    if (subscriber) void subscriber.subscribe(channel);
  }
  set.add(listener);
  return () => set.delete(listener);
}

export async function publishInvalidation(channel: string): Promise<void> {
  if (!publisher) {
    listeners.get(channel)?.forEach((fn) => fn());
    return;
  }
  await publisher.publish(channel, '1');
}
