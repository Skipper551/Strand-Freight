import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // The time limits only catch a hang. Speed is not what these tests check, and the deploy runner is slower than most.
  test: { testTimeout: 60_000 },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
