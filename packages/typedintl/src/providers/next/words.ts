"use client";

import type { IRMessage } from "../../syntax/icu/ir.js";
import { ICU_COMPILED_VERSION } from "../../syntax/icu/packed.js";
import { registerCompiled } from "../../syntax/icu/registry.js";

/** Props of {@link NamespaceWords}. */
export interface NamespaceWordsProps {
  /** The locale the words are in. */
  readonly locale: string;
  /** Each namespace's words, by its id. */
  readonly words: Readonly<Record<string, object>>;
  /** Their precompiled ICU messages, for a client without the parser. */
  readonly icu?: Readonly<Record<string, IRMessage>> | undefined;
}

/** Same well-known symbol as `namespace/runtime.ts`: words a page carried, by `locale\0id`. */
const SEEDED = Symbol.for("typedintl.seeded");

/**
 * Hands the words of a route segment's namespaces, sent with its RSC payload, to the namespace
 * runtime: its Client Components render with them before hydration and on a client navigation
 * alike, and no words chunk is requested for them (the server's HTML render reads them too: the
 * same words, keyed by locale and id, so one realm's requests share them). Rendered by
 * `withRouteWords` (the server entry) before the segment; a Client Component of its own, so the
 * server sends its props.
 *
 * @param props - See {@link NamespaceWordsProps}.
 * @returns Nothing.
 * @internal
 */
export function NamespaceWords({ locale, words, icu }: NamespaceWordsProps): null {
  if (icu !== undefined) registerCompiled(icu, ICU_COMPILED_VERSION);
  const found: unknown = Reflect.get(globalThis, SEEDED);
  const store = found instanceof Map ? found : new Map<string, unknown>();
  if (store !== found) Object.defineProperty(globalThis, SEEDED, { value: store });
  // Bounded with no limit of its own: only the server's route words write here, keyed by a
  // namespace the app defines and a locale it has words in, so there are at most as many entries
  // as namespaces times locales. A limit that cleared the store would drop words a render in
  // flight has not taken yet, and its components would load them again.
  for (const id of Object.keys(words)) store.set(`${locale}\0${id}`, words[id]);
  return null;
}
