#!/usr/bin/env node
import { isMainThread } from "node:worker_threads";
import { runCli } from "./cli.js";

if (isMainThread) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
