import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false,
    projects: ['shared/vitest.config.ts', 'api/vitest.config.ts', 'web/vitest.config.ts']
  }
});
