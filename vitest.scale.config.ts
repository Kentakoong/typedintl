import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * Heavy scaling, memory, soak and multi-worker CLI tests (`*.scale.test.ts`), run by
 * `pnpm test:scale`. Same aliases and defines as the default config (not `mergeConfig`, which
 * would concatenate the include/exclude lists). Files run one at a time in forked processes:
 * CPU-time ratios read `process.cpuUsage()` (the whole process), heap and allocation checks need
 * `--expose-gc`,
 * and the CLI worker pool tests spawn their own threads.
 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["packages/*/test/**/*.scale.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", ".claude/**", "packages/*/test/fixtures/**"],
    pool: "forks",
    // `--allow-natives-syntax`: string flatness checks (`%StringIsFlat`) in the memory tests.
    // `--min-semi-space-size=16` (MB): fewer scavenges during heap and allocation measurements.
    execArgv: ["--expose-gc", "--allow-natives-syntax", "--min-semi-space-size=16"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
