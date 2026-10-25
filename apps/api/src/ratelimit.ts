/**
 * Fixed-window rate limiting, in memory.
 *
 * A map, a window size, a limit, and a `check` that also records the
 * attempt. That is the whole mechanism: no token bucket, no sliding window,
 * no library. The clock is injected so a test can step to the far side of a
 * window and watch it reset deterministically.
 *
 * The key is the caller's to choose — the server keys invitation creation
 * and acceptance per actor and per action — so two different actions by one
 * actor never share a budget, and one actor can never spend another's.
 */
export type RateLimitConfig = {
  readonly windowMs: number;
  readonly limit: number;
};

export type RateLimiter = {
  /** Records the attempt and answers whether it is inside the limit. */
  readonly check: (key: string) => boolean;
};

export const createRateLimiter = (options: {
  readonly windowMs: number;
  readonly limit: number;
  readonly now: () => number;
}): RateLimiter => {
  const { windowMs, limit } = options;
  const windows = new Map<string, { readonly startedAt: number; count: number }>();

  return {
    check: (key) => {
      const at = options.now();
      const current = windows.get(key);
      if (current === undefined || at - current.startedAt >= windowMs) {
        // A fresh window: this attempt is its first, and it always fits —
        // a limit below 1 is a configuration bug, not a caller's problem.
        windows.set(key, { startedAt: at, count: 1 });
        return limit >= 1;
      }
      current.count += 1;
      return current.count <= limit;
    },
  };
};
