import { join } from "node:path";
import { type Adapter, lengthOf } from "../adapter.ts";
import { type CatalogSet, importGenerated, paraglideDir } from "../paths.ts";
import { INPUT, strong } from "../scenarios.ts";

type Locale = "en" | "de";
type MessageFn = ((inputs?: object, options?: { locale?: Locale }) => string) & {
  parts?: (inputs?: object) => MessagePart[];
};
type MessagePart = { type: string; value?: string; name?: string };
interface Runtime {
  setLocale: (locale: Locale, options?: { reload?: boolean }) => void;
}

async function load(set: CatalogSet): Promise<{ m: Record<string, MessageFn>; runtime: Runtime }> {
  const dir = paraglideDir(set, "node");
  const messages = await importGenerated<{ m: Record<string, MessageFn> }>(
    join(dir, "messages.js"),
  );
  const runtime = await importGenerated<Runtime>(join(dir, "runtime.js"));
  return { m: messages.m, runtime };
}

/** App code: Paraglide returns markup as parts; frameworks render them, here as strings. */
function renderParts(parts: readonly MessagePart[]): string {
  let out = "";
  let inner = "";
  let open = false;
  for (const part of parts) {
    if (part.type === "markup-start") open = true;
    else if (part.type === "markup-end") {
      out += strong(inner);
      inner = "";
      open = false;
    } else if (open) inner += part.value ?? "";
    else out += part.value ?? "";
  }
  return out;
}

const call = (
  fn: MessageFn | undefined,
  inputs?: object,
  options?: { locale?: Locale },
): string => {
  if (fn === undefined) throw new Error("missing Paraglide message");
  return fn(inputs ?? {}, options);
};

const adapter: Adapter = {
  id: "paraglide",
  label: "Paraglide JS (compiled functions)",
  packages: ["@inlang/paraglide-js", "@inlang/plugin-message-format"],
  notes: {
    nested: "nested keys compile to one flat function per message",
    rich: "`.parts()` rendered by app code (frameworks ship renderers)",
    numberDate:
      "the generated `registry.datetime` creates a new `Intl.DateTimeFormat` on every call when the message sets no `timeZone` (so it follows host time zone changes); that is most of this cell",
    missing:
      "base-locale fallback compiled into the function (a constant return, so the cell is call overhead only); de via `{ locale }` option",
    coldStart: "no instance to create: `setLocale` + first call (module load not timed)",
  },
  async cases() {
    const { m, runtime } = await load("scenario");
    runtime.setLocale("en", { reload: false });
    const { simple, greeting, items, invite, payment, terms, onlyEn } = m;
    const nested = m["nested.deep.title"];
    const de = { locale: "de" } as const;
    return {
      simple: () => call(simple),
      nested: () => call(nested),
      interpolation: () => call(greeting, INPUT.greeting),
      plural: () => call(items, { count: INPUT.count }),
      select: () => call(invite, { gender: INPUT.gender }),
      numberDate: () => call(payment, { amount: INPUT.amount, date: INPUT.date }),
      rich: () => renderParts(terms?.parts?.({}) ?? []),
      missing: () => call(onlyEn, {}, de),
      switchLocale: () => {
        runtime.setLocale("de", { reload: false });
        const first = call(simple);
        runtime.setLocale("en", { reload: false });
        return `${first}|${call(simple)}`;
      },
      coldStart: () => {
        runtime.setLocale("en", { reload: false });
        return call(greeting, INPUT.greeting);
      },
    };
  },
  async scale(set, messages) {
    const { m } = await load(set);
    const fns = messages.map((message) => m[message.key]);
    const formatAll = (): number => {
      let total = 0;
      for (const locale of ["en", "de"] as const) {
        const options = { locale };
        for (const [i, message] of messages.entries()) {
          total += lengthOf(
            call(
              fns[i],
              message.kind === "text"
                ? {}
                : message.kind === "interp"
                  ? INPUT.greeting
                  : { count: INPUT.count },
              options,
            ),
          );
        }
      }
      return total;
    };
    return { retain: { m, fns }, formatAll };
  },
};

export default adapter;
