interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  __TANDEM_PROFILER__?: {
    columns: Record<
      string,
      {
        renders: number;
        lastActualDurationMs: number;
        totalActualDurationMs: number;
      }
    >;
    reset: () => void;
  };
}
