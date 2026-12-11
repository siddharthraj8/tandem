export type MarkerShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'plus' | 'hexagon';

export interface MarkerSpec {
  index: number;
  name: string;
  color: string;
  shape: MarkerShape;
}

export const MARKER_SPECS: readonly MarkerSpec[] = [
  { index: 0, name: 'Cobalt', color: '#2F63D9', shape: 'circle' },
  { index: 1, name: 'Amber', color: '#E3A008', shape: 'square' },
  { index: 2, name: 'Viridian', color: '#1B8F63', shape: 'triangle' },
  { index: 3, name: 'Magenta', color: '#C03577', shape: 'diamond' },
  { index: 4, name: 'Violet', color: '#6A4BD6', shape: 'plus' },
  { index: 5, name: 'Teal', color: '#0F8B99', shape: 'hexagon' }
];

export const PALETTE_TOKENS = {
  Mist: '#E9EDF0',
  Channel: '#DDE3E8',
  Sheet: '#FCFDFD',
  Ink: '#1E2A44',
  Slate: '#4F5E73',
  Edge: '#C5CED7',
  Brick: '#B3322A',
  Cobalt: '#2F63D9'
} as const;

export function getMarkerSpec(markerIndex: number): MarkerSpec {
  const safeIndex = Math.abs(Math.trunc(markerIndex)) % MARKER_SPECS.length;
  return MARKER_SPECS[safeIndex]!;
}
