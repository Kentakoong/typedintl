import type { NextConfig } from "next";

const config: NextConfig = {
  // typedintl is a workspace package here; consumers installing from npm do not need this.
  transpilePackages: [],
};

export default config;
