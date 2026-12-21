/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- A mock is partial by design. */
import { describe, expect, it } from "vitest";
import type { ErrorClient } from "../../src/errors/index.js";
import { createErrorClientMock } from "../../src/testing/index.js";
import type { apiErrors } from "../fixtures/error-contract.js";

describe("createErrorClientMock", () => {
  it("fills in the loading surface as a loaded client", async () => {
    const client = createErrorClientMock<typeof apiErrors>({
      from: () => ({}) as never,
      message: () => "Nope.",
    });
    expect(client.ready).toBe(true);
    await expect(client.preload()).resolves.toBeUndefined();
    const stop = client.subscribe(() => undefined);
    expect(typeof stop).toBe("function");
    expect(client.message(client.from({ code: "x" }))).toBe("Nope.");
  });

  it("is an ErrorClient, and members the test gives win", () => {
    const client: ErrorClient<typeof apiErrors> = createErrorClientMock<typeof apiErrors>({
      ready: false,
    });
    expect(client.ready).toBe(false);
  });
});
