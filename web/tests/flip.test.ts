import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CardFlipController,
  computeFlipDelta,
  FLIP_DURATION_MS,
  hasSignificantDelta,
  prefersReducedMotion
} from '../src/lib/flip';

describe('FLIP settle animation utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses a duration between 160ms and 200ms and filters sub-pixel deltas', () => {
    expect(FLIP_DURATION_MS).toBeGreaterThanOrEqual(160);
    expect(FLIP_DURATION_MS).toBeLessThanOrEqual(200);

    const delta = computeFlipDelta({ left: 100, top: 200 }, { left: 420, top: 80 });
    expect(delta).toEqual({ dx: -320, dy: 120 });
    expect(hasSignificantDelta(delta)).toBe(true);
    expect(hasSignificantDelta({ dx: 0.4, dy: -0.5 })).toBe(false);
  });

  it('respects prefers-reduced-motion and skips FLIP animations when enabled', () => {
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)'
      })
    });

    expect(prefersReducedMotion()).toBe(true);

    const controller = new CardFlipController();
    const fakeContainer = {
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      scrollLeft: 0,
      scrollTop: 0,
      querySelectorAll: () => [],
      querySelector: () => null
    } as unknown as HTMLElement;

    controller.setContainer(fakeContainer);
    controller.capture();
    expect(controller.play()).toEqual([]);
  });
});
