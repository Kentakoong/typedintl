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
