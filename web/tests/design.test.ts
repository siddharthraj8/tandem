import { describe, expect, it } from 'vitest';
import { MARKER_SPECS, PALETTE_TOKENS, getMarkerSpec } from '../src/design/markers';
import { parsePathname } from '../src/lib/router';

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('design tokens and member markers', () => {
  it('defines 6 unique geometric member markers indexed 0..5', () => {
    expect(MARKER_SPECS).toHaveLength(6);
    const colors = new Set(MARKER_SPECS.map((spec) => spec.color));
    const shapes = new Set(MARKER_SPECS.map((spec) => spec.shape));
    expect(colors.size).toBe(6);
    expect(shapes.size).toBe(6);

    MARKER_SPECS.forEach((spec, idx) => {
      expect(spec.index).toBe(idx);
      expect(getMarkerSpec(idx)).toEqual(spec);
    });

    expect(getMarkerSpec(6).index).toBe(0);
    expect(getMarkerSpec(-1).index).toBe(1);
  });

  it('meets WCAG AA 4.5:1 text contrast across primary palette pairings', () => {
    const surfaces = [PALETTE_TOKENS.Mist, PALETTE_TOKENS.Channel, PALETTE_TOKENS.Sheet];
    const foregrounds = [PALETTE_TOKENS.Ink, PALETTE_TOKENS.Slate, PALETTE_TOKENS.Brick];

    for (const bg of surfaces) {
      for (const fg of foregrounds) {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }

    expect(contrastRatio(PALETTE_TOKENS.Sheet, PALETTE_TOKENS.Ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(PALETTE_TOKENS.Sheet, PALETTE_TOKENS.Cobalt)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(PALETTE_TOKENS.Sheet, PALETTE_TOKENS.Brick)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('parsePathname', () => {
  it('parses auth, board list, board workspace, and invite routes', () => {
    expect(parsePathname('/login')).toEqual({ kind: 'login' });
    expect(parsePathname('/register')).toEqual({ kind: 'register' });
    expect(parsePathname('/')).toEqual({ kind: 'boards' });
    expect(parsePathname('/boards/board-123')).toEqual({ kind: 'board', boardId: 'board-123' });
    expect(parsePathname('/invite/token-xyz')).toEqual({ kind: 'invite', token: 'token-xyz' });
  });
});
