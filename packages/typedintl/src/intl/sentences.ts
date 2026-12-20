/**
 * Languages that put no space between sentences: the full stop `。` closes one and the next
 * follows at once (Chinese, Japanese).
 */
const NO_SENTENCE_SPACE: ReadonlySet<string> = new Set(["ja", "zh", "yue"]);

/**
 * What stands between two sentences of one paragraph in `locale`: one space, and nothing in
 * Chinese and Japanese. For a sentence that is no string (rich text in JSX), put it between the
 * two as its own child; join strings with {@link joinSentences}.
 *
 * @param locale - BCP 47 locale.
 * @returns `" "`, or `""` in Chinese and Japanese.
 * @example <>{t.rich("sent", { link })}{sentenceSeparator(locale)}{t("expiry")}</>
 */
export const sentenceSeparator = (locale: string): string =>
  NO_SENTENCE_SPACE.has((locale.split(/[-_]/u)[0] ?? "").toLowerCase()) ? "" : " ";

/**
 * Sentences as one paragraph in `locale`: the ones that are there, in order, with the locale's
 * {@link sentenceSeparator} between them. A sentence left out (`null`, `undefined`, `false` or
 * `""`) leaves no gap; any other is kept as written, its own spaces (and a part of spaces only)
 * included. Two sentences that always show together are one message, not a join.
 *
 * @param locale - BCP 47 locale.
 * @param sentences - The sentences; a missing one is skipped.
 * @returns The paragraph.
 * @example joinSentences(locale, [t("help"), isOff ? t("offReason") : null])
 */
export const joinSentences = (
  locale: string,
  sentences: readonly (string | null | undefined | false)[],
): string =>
  sentences
    .filter((sentence): sentence is string => typeof sentence === "string" && sentence !== "")
    .join(sentenceSeparator(locale));
