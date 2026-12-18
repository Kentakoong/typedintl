import { exampleConfig } from "../e2e/config";

// `pnpm test`: also the HTTP tests in e2e/, against `pnpm dev` (`node --watch`, which restarts on
// an edit) and `pnpm start`. There is no build: Node runs the TypeScript sources.
const node = "node --import @typedintl/cli/register";

export default exampleConfig({
  dev: { command: () => `${node} --watch src/server.ts` },
  build: { command: () => `${node} src/server.ts` },
});
