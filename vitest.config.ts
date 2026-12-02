import { defineConfig } from 'vitest/config';
export default defineConfig({
  assetsInclude: ['**/money/fixtures/*'],
  test: {
    environment: 'edge-runtime',
    env: { LIFT_VAULT_KEY: 'dGVzdC1vbmx5LXZhdWx0LWtleS0zMi1ieXRlcy1sbmc' },
    include: ['convex/**/*.test.ts', 'src/**/*.test.ts', 'spec/**/*.test.ts', 'shared/**/*.test.ts'],
    exclude: ['spec/mobile/**', 'spec/lean/**', '**/node_modules/**'],
  },
});
