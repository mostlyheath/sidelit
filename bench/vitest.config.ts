import { defineConfig } from "vitest/config";

// `pnpm bench`. One file at a time, so one benchmark does not run beside another.
export default defineConfig({
  test: { include: ["bench/**/*.bench.ts"], fileParallelism: false, testTimeout: 300_000 },
});
