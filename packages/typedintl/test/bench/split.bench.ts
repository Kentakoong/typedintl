import { describe, it } from "vitest";
import {
  eagerApp,
  eagerRequest,
  renderedKeys,
  routeNamespaces,
  splitRequest,
  splitRequestStreamed,
  warmSplitApp,
} from "../fixtures/split-request.js";

const eager = eagerApp();
const split = await warmSplitApp();

describe("warm server request, split namespaces vs eager (500 namespaces)", () => {
  for (const total of [50, 140]) {
    it(`preloads ${total} loaded namespaces, renders 8 keys, dehydrates`, async ({ bench }) => {
      const groups = routeNamespaces(total);
      const keys = renderedKeys(groups);
      await bench.compare(
        bench("eager", () => eagerRequest(eager, keys)),
        bench(`split, ${total} namespaces`, () => splitRequest(split, groups, keys)),
        bench(`split, ${total} namespaces, streamed (dehydrateUntil)`, () =>
          splitRequestStreamed(split, groups, keys)),
        { time: 300 },
      );
    });
  }
});
