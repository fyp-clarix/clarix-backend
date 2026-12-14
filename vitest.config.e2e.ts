import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/e2e/global-setup.ts'],
    setupFiles: ['./test/e2e/setup-env.ts'],
    // All files share one database and truncate it between tests.
    fileParallelism: false,
    hookTimeout: 30_000,
    // Journeys register several accounts (deliberately slow password hashing) and take over the 5 s default on CI
    // runners. A test past its timeout keeps running, so its queries then deadlock with the next test's TRUNCATE.
    testTimeout: 30_000,
  },
});
