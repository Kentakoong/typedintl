import { withTypedintl } from "@typedintl/cli/next";
import type { NextConfig } from "next";

const config: NextConfig = {
  // typedintl is a workspace package here; consumers installing from npm do not need this.
  transpilePackages: [],
};

// Precompiles each catalog's ICU messages at build time (webpack and Turbopack) and swaps
// `@typedintl/core/syntax/icu` for its parser-free build, so the ICU parser never reaches the client.
// `root` is where typedintl.config.ts lives, so `next build <dir>` works from any directory.
export default withTypedintl(config, { root: import.meta.dirname });
