---
"@typedintl/core": patch
---

- `formatDateRange` writes the hours of a time range or date-time range with the padding the same options give a single time: Thai, Spanish and Japanese interval patterns dropped it (`0:00–1:00` for `00:00`). The padding digit is the numbering system's own (`۰` in Persian). A range under `hour: "numeric"` in English is unchanged; with `hour: "2-digit"` it now reads `12:00 – 01:00 AM`, as its single time does.
- `formatDateRange` with `timeZoneName` (and a time in the format) labels each end with its own time zone name when the offset differs between the ends (a daylight-saving change: `1:00 AM EST – 4:00 AM EDT`); a time-only range over days keeps the dates Intl adds, where it had put one label on both.
- `rangeSeparator(format, separator?)` in `@typedintl/core/intl` returns the mark a `Intl.NumberFormat` or `Intl.DateTimeFormat` writes between a range's ends (`–`, Japanese `～`, Korean `~`, without a word every end opens or closes with), for joining two ends formatted apart. It takes the `separator` option of `joinRange`.

Behaviour change: a time range with `hour: "2-digit"` (Thai, Spanish, Japanese, and English `12:00 – 01:00 AM`) is padded as its single time is, and a range across a daylight-saving change with `timeZoneName` has two labels.
