/** A fixed window per key (an address, a token): true while the key is within its limit. In this process only. */
export class Limiter {
  private readonly windows = new Map<string, { start: number; n: number }>();
  constructor(
    private readonly max: number,
    private readonly ms = 60_000,
  ) {}
  take(key: string, n = 1): boolean {
    const now = Date.now();
    if (this.windows.size > 10_000)
      for (const [k, w] of this.windows) if (now - w.start >= this.ms) this.windows.delete(k);
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.ms) {
      this.windows.set(key, { start: now, n });
      return n <= this.max;
    }
    w.n += n;
    return w.n <= this.max;
  }
}
