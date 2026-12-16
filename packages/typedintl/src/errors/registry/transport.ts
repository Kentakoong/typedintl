/**
 * Title of `internal.unexpected`. A constant, not `TRANSPORT_CODES[...].title`: a property read at
 * module level keeps the whole table in single-file bundles that never use it.
 */
export const UNEXPECTED_TITLE = "Unexpected error";

/**
 * Transport codes merged into every registry: the client produces them for failures that never
 * reached the API contract (offline, timeout, abort, unreadable body), and the server uses
 * `internal.unexpected` for every unhandled error.
 */
export const TRANSPORT_CODES = {
  "network.offline": {
    origin: "client",
    surface: "toast",
    retryable: true,
    title: "Network unavailable",
  },
  "network.timeout": {
    origin: "client",
    surface: "toast",
    retryable: true,
    title: "Request timed out",
  },
  "network.aborted": { origin: "client", surface: "toast", title: "Request aborted" },
  "response.invalid": {
    origin: "client",
    surface: "toast",
    retryable: true,
    title: "Unreadable response",
  },
  "internal.unexpected": {
    origin: "server",
    status: 500,
    surface: "toast",
    title: UNEXPECTED_TITLE,
  },
} as const;

/** Domains of the transport codes. */
export const TRANSPORT_DOMAINS = [
  { id: "network", description: "Client-side network failures" },
  { id: "response", description: "Responses the client cannot read" },
  { id: "internal", description: "Unhandled server errors" },
] as const;

/** Transport codes as a type. */
export type TransportCodes = typeof TRANSPORT_CODES;

/** The fallback code for every unhandled error. */
export const INTERNAL_UNEXPECTED = "internal.unexpected";

/**
 * Names of {@link TRANSPORT_CODES}, for code that only asks whether a code is one of them (the
 * error client): it then bundles five strings instead of the table and its English titles.
 */
const TRANSPORT_CODE_NAMES: readonly string[] = [
  "network.offline",
  "network.timeout",
  "network.aborted",
  "response.invalid",
  INTERNAL_UNEXPECTED,
] satisfies readonly (keyof TransportCodes)[];

/**
 * Whether `code` is one of the {@link TRANSPORT_CODES}.
 *
 * @param code - Code.
 * @returns `true` for a transport code.
 */
export const isTransportCode = (code: string): boolean => TRANSPORT_CODE_NAMES.includes(code);
