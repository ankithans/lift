import { defineConfig } from 'vitest/config';
export default defineConfig({
  assetsInclude: ['**/money/fixtures/*'],
  test: {
    environment: 'edge-runtime',
    include: ['convex/**/*.test.ts', 'src/**/*.test.ts', 'spec/**/*.test.ts'],
    exclude: ['spec/mobile/**', 'spec/lean/**', '**/node_modules/**'],
  },
});
