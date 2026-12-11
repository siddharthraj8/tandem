import type { ProfilerOnRenderCallback } from 'react';

export interface ColumnProfilerRecord {
  renders: number;
  lastActualDurationMs: number;
  totalActualDurationMs: number;
}

export interface TandemProfilerRegistry {
  columns: Record<string, ColumnProfilerRecord>;
  reset: () => void;
}

function getRegistry(): TandemProfilerRegistry | null {
  if (typeof window === 'undefined' || !import.meta.env.DEV) {
    return null;
  }
  if (!window.__TANDEM_PROFILER__) {
    const registry: TandemProfilerRegistry = {
      columns: {},
      reset: () => {
        registry.columns = {};
      }
    };
    window.__TANDEM_PROFILER__ = registry;
  }
  return window.__TANDEM_PROFILER__;
}

export const handleColumnProfilerRender: ProfilerOnRenderCallback = (
  id,
  _phase,
  actualDuration
) => {
  const registry = getRegistry();
  if (!registry) {
    return;
  }
  const existing = registry.columns[id];
  const record: ColumnProfilerRecord = existing
    ? {
        renders: existing.renders + 1,
        lastActualDurationMs: actualDuration,
        totalActualDurationMs: existing.totalActualDurationMs + actualDuration
      }
    : {
        renders: 1,
        lastActualDurationMs: actualDuration,
        totalActualDurationMs: actualDuration
      };
  registry.columns[id] = record;

  if (id.startsWith('column:') && typeof document !== 'undefined') {
    const columnId = id.slice('column:'.length);
    const el = document.querySelector(`[data-column-id="${columnId}"]`);
    if (el) {
      el.setAttribute('data-profiler-renders', String(record.renders));
      el.setAttribute('data-profiler-last-ms', actualDuration.toFixed(2));
    }
  }
};
