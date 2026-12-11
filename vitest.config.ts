import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['shared/vitest.config.ts', 'api/vitest.config.ts', 'web/vitest.config.ts']
  }
});
