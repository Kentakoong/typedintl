// The smallest intl an error client reads: the messages of one catalog, by key.
const MESSAGES: Record<string, string> = {
  "errors.billing.card_declined_marker.message": "Card {brand} was declined.",
  "errors.generic.server.message": "The server had a problem.",
};

export const intl = {
  getLocale: () => "en",
  has: (key: string) => key in MESSAGES,
  t: (key: string, params?: Record<string, unknown>) =>
    (MESSAGES[key] ?? key).replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name])),
};

export const wire = {
  code: "billing.card_declined_marker",
  status: 402,
  params: { brand: "Visa" },
};
