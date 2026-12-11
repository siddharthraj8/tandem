export interface SlidingWindowLimiter {
  tryAcquire(nowMs: number): boolean;
}

export function createSlidingWindowLimiter(
  maxEvents: number,
  windowMs: number = 1_000
): SlidingWindowLimiter {
  const timestamps: number[] = [];

  return {
    tryAcquire(nowMs: number): boolean {
      const cutoff = nowMs - windowMs;
      while (timestamps.length > 0 && timestamps[0]! <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length >= maxEvents) {
        return false;
      }
      timestamps.push(nowMs);
      return true;
    }
  };
}
