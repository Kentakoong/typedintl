import { describe, expect, it } from "vitest";
import { createNamespaceSet } from "../../src/split/index.js";
import {
  eagerApp,
  eagerRequest,
  NAMESPACES,
  splitApp,
  renderedKeys,
  routeNamespaces,
  splitRequestSync,
  warmSplitApp,
} from "../fixtures/split-request.js";
import { allocatedBytes, bytesPerCall } from "../helpers/allocation.js";

const TIMEOUT = 120_000;

const log = (line: string): void => {
  if (process.env["TYPEDINTL_SCALE_LOG"] !== undefined) process.stdout.write(`[scale] ${line}\n`);
};

// Each probe asks about a different path, before its cover has been cached.
// Copying all 500 module names would cost at least 2 KB per lookup just for the array.
it("a first readiness check does not copy the catalog index", async () => {
  const set = createNamespaceSet(splitApp());
  await set.preload("en", []);
  const names = NAMESPACES.map((name) => [name]);
  let at = 0;
  let pending = 0;
  const bytes = allocatedBytes(() => {
    if (!set.isLoaded("en", names[at++] ?? [])) pending++;
  }, names.length);
  expect(pending).toBe(names.length);
  log(`cold namespace lookup: ${(bytes / names.length).toFixed(1)} B/call`);
  expect(bytes / names.length).toBeLessThan(1500);
});

// A warm server request on a 500-namespace split catalog (see the fixture), against the eager
// app rendering the same keys. Before: every name went into a growing `Set`, then a copy (+4.8 KB
// over eager at 50 namespaces, +13.2 KB at 140). Now a module's name is checked with one mark per
// module, and the request keeps one list of names.
describe("a warm split request", () => {
  it(
    "preloading loaded namespaces a set holds allocates nothing (no promise, no copy)",
    { timeout: TIMEOUT },
    async () => {
      const i18n = await warmSplitApp();
      const [global, route] = routeNamespaces(140);
      const set = createNamespaceSet(i18n);
      void set.preload("th", global);
      const bytes = bytesPerCall(() => set.preload("th", route), 5000);
      log(`warm preload of ${route.length} namespaces: ${bytes.toFixed(1)} B/call`);
      expect(bytes).toBeLessThan(4);
    },
  );

  for (const [total, limit] of [
    [50, 4500],
    [140, 7000],
  ] as const) {
    it(`costs little over eager with ${total} namespaces`, { timeout: TIMEOUT }, async () => {
      const eager = eagerApp();
      const split = await warmSplitApp();
      const groups = routeNamespaces(total);
      const keys = renderedKeys(groups);
      const eagerBytes = bytesPerCall(() => eagerRequest(eager, keys), 5000);
      const splitBytes = bytesPerCall(() => splitRequestSync(split, groups, keys), 5000);
      log(`request, ${total} namespaces: eager ${eagerBytes} B, split ${splitBytes} B`);
      // The set, its marks (one byte per module), its list of names and the dehydrated copy.
      expect(splitBytes - eagerBytes).toBeLessThan(limit);
    });
  }
});
