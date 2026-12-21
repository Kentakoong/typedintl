import { describe, expectTypeOf, it } from "vitest";
import {
  bindErrors,
  createErrorClient,
  defineErrors,
  p,
  type CodeOf,
  type ErrorClient,
  type ParamsOf,
} from "../../src/errors/index.js";

const apiErrors = defineErrors({
  name: "lazy-api",
  version: "1.0.0",
  domains: ["room"],
  codes: { "room.full": { status: 409, params: { name: p.string() } } },
});
const intl = { getLocale: () => "en", t: (key: string) => key };

type Module = { readonly apiErrors: typeof apiErrors; readonly version: string };
declare const loadModule: () => Promise<Module>;
declare const loadRegistry: () => Promise<typeof apiErrors>;

describe("lazy registry types", () => {
  it("come from the loader's module", () => {
    const fromModule = createErrorClient(loadModule, { intl });
    expectTypeOf(fromModule).toEqualTypeOf<ErrorClient<typeof apiErrors>>();
    expectTypeOf<CodeOf<typeof fromModule.registry>>().toEqualTypeOf<CodeOf<typeof apiErrors>>();
    const fromRegistry = createErrorClient(loadRegistry, { intl });
    expectTypeOf(fromRegistry.registry).toEqualTypeOf<typeof apiErrors>();
    expectTypeOf<
      ParamsOf<typeof fromRegistry.registry, "room.full">["name"]
    >().toEqualTypeOf<string>();
    fromRegistry.is(undefined, "room.full");
    // @ts-expect-error -- not a code
    fromRegistry.is(undefined, "room.nope");
  });

  it("bindErrors takes a loader too", () => {
    const binding = bindErrors(loadModule);
    expectTypeOf(binding.create(intl).registry).toEqualTypeOf<typeof apiErrors>();
  });

  it("an eager client has preload() and ready as well", () => {
    const eager = createErrorClient(apiErrors, { intl });
    expectTypeOf(eager.ready).toEqualTypeOf<boolean>();
    expectTypeOf(eager.preload()).toEqualTypeOf<Promise<void>>();
  });
});
