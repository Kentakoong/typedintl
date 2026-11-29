import { createIntl, createIntlCache, type IntlCache, type IntlShape } from "@formatjs/intl";
import { type Adapter, lengthOf } from "../adapter.ts";
import { loadCatalog } from "../paths.ts";
import { INPUT, strong, TIME_ZONE } from "../scenarios.ts";

type Messages = Record<string, never>;

/**
 * `createIntl` with a shared `createIntlCache()`, as react-intl's `IntlProvider` does (its cache
 * survives locale changes). Errors are routed to a no-op handler instead of `console.error`.
 */
function make(locale: string, messages: Messages, cache: IntlCache): IntlShape<string> {
  return createIntl({ locale, messages, timeZone: TIME_ZONE, onError: () => {} }, cache);
}

// Descriptors are module constants, as with `defineMessages`.
const D = {
  simple: { id: "simple" },
  nested: { id: "nested.deep.title" },
  greeting: { id: "greeting" },
  items: { id: "items" },
  invite: { id: "invite" },
  payment: { id: "payment" },
  terms: { id: "terms" },
} as const;

export function formatjsAdapter(meta: Pick<Adapter, "id" | "label" | "packages">): Adapter {
  return {
    ...meta,
    notes: { missing: "`defaultMessage` (the en source message), formatjs's fallback mechanism" },
    async cases() {
      const en = await loadCatalog<Messages>(meta.id, "scenario", "en");
      const de = await loadCatalog<Messages>(meta.id, "scenario", "de");
      const cache = createIntlCache();
      const intl = make("en", en, cache);
      const deIntl = make("de", de, cache);
      const missing = { id: "onlyEn", defaultMessage: en["onlyEn"] as unknown as string };
      return {
        simple: () => intl.formatMessage(D.simple),
        nested: () => intl.formatMessage(D.nested),
        interpolation: () => intl.formatMessage(D.greeting, INPUT.greeting),
        plural: () => intl.formatMessage(D.items, { count: INPUT.count }),
        select: () => intl.formatMessage(D.invite, { gender: INPUT.gender }),
        numberDate: () => intl.formatMessage(D.payment, { amount: INPUT.amount, date: INPUT.date }),
        rich: () => String(intl.formatMessage(D.terms, { b: strong })),
        missing: () => deIntl.formatMessage(missing),
        switchLocale: () => {
          const first = make("de", de, cache).formatMessage(D.simple);
          return `${first}|${make("en", en, cache).formatMessage(D.simple)}`;
        },
        coldStart: () =>
          make("en", en, createIntlCache()).formatMessage(D.greeting, INPUT.greeting),
      };
    },
    async scale(set, messages) {
      const cache = createIntlCache();
      const intls = [
        make("en", await loadCatalog<Messages>(meta.id, set, "en"), cache),
        make("de", await loadCatalog<Messages>(meta.id, set, "de"), cache),
      ];
      const descriptors = messages.map((message) => ({ id: message.key }));
      const formatAll = (): number => {
        let total = 0;
        for (const intl of intls) {
          for (const [i, message] of messages.entries()) {
            const descriptor = descriptors[i] ?? { id: message.key };
            total += lengthOf(
              message.kind === "text"
                ? intl.formatMessage(descriptor)
                : intl.formatMessage(
                    descriptor,
                    message.kind === "interp" ? INPUT.greeting : { count: INPUT.count },
                  ),
            );
          }
        }
        return total;
      };
      return { retain: { intls, descriptors }, formatAll };
    },
  };
}
