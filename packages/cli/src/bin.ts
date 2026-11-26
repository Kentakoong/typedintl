#!/usr/bin/env node
import { TYPEDINTL_CLI_VERSION } from "./index.js";

if (process.argv.includes("--version")) {
  console.log(TYPEDINTL_CLI_VERSION);
}
