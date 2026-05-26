import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Run test files sequentially — each file does a full DB reset
    fileParallelism: false,
    // Set DATABASE_URL before any module loads so client.ts pool uses the test DB
    env: {
      DATABASE_URL: 'postgresql://blue:blue@localhost:5432/blue_timeline_test',
    },
    include: ['tests/**/*.test.ts'],
  },
})
