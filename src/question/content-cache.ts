import { publishInvalidation, subscribeInvalidation } from '../common/redis-invalidation';

let epoch = 0;
subscribeInvalidation('qml:content', () => epoch++);

export const touchContent = (): void => {
  epoch++;
  void publishInvalidation('qml:content');
};

export class ContentCache<V> {
  private readonly entries = new Map<string, { value: V; epoch: number; at: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max = 1000,
  ) {}

  get(key: string): V | undefined {
    const e = this.entries.get(key);
    if (!e || e.epoch !== epoch || Date.now() - e.at > this.ttlMs) return undefined;
    return e.value;
  }

  set(key: string, value: V): V {
    if (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value);
    this.entries.set(key, { value, epoch, at: Date.now() });
    return value;
  }
}
