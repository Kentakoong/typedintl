import type { ErrorClient, ErrorRegistry } from "../errors/index.js";

/** What {@link createErrorClientMock} fills in when a test leaves it out. */
type MockedMembers = "ready" | "preload" | "subscribe";

/**
 * A stand-in `ErrorClient` for component tests: pass the members the component under test uses
 * and the rest of the loading surface (`ready`, `preload()`, `subscribe()`) is filled in as an
 * already-loaded client, so adding to `ErrorClient` does not break the mock.
 *
 * @param members - The members the test needs (`from`, `present`, `message`, ...).
 * @returns The mock, typed as an `ErrorClient`. A member the test left out is `undefined`, so
 *   calling it throws and shows what the test needs to provide.
 * @example
 * ```ts
 * const client = createErrorClientMock<typeof apiErrors>({
 *   message: () => "Something went wrong.",
 * });
 * ```
 */
export function createErrorClientMock<TRegistry extends ErrorRegistry>(
  members: Partial<Omit<ErrorClient<TRegistry>, MockedMembers>> &
    Partial<Pick<ErrorClient<TRegistry>, MockedMembers>> = {},
): ErrorClient<TRegistry> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/consistent-type-assertions -- A mock provides only what its test uses; an unprovided member is `undefined`.
  return {
    ready: true,
    preload: () => Promise.resolve(),
    subscribe: () => () => undefined,
    ...members,
  } as ErrorClient<TRegistry>;
}
