/* oxlint-disable typescript/no-unsafe-call, typescript/no-unsafe-return, typescript/no-unsafe-assignment, typescript/no-unsafe-member-access -- An untyped JavaScript fixture: it is built, not type-checked. */
// The smallest intl an error client reads: the messages of one catalog, by key.
const MESSAGES = {
  "errors.billing.card_declined_marker.message": "Card {brand} was declined.",
  "errors.generic.server.message": "The server had a problem.",
};

export const intl = {
  getLocale: () => "en",
  has: (key) => key in MESSAGES,
  t: (key, params) =>
    (MESSAGES[key] ?? key).replaceAll(/\{(\w+)\}/gu, (_, name) => String(params?.[name])),
};

export const wire = {
  code: "billing.card_declined_marker",
  status: 402,
  params: { brand: "Visa" },
};
