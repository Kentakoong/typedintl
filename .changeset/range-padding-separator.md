---
"@typedintl/core": patch
---

- `formatDateRange` writes the hours of a time range or date-time range with the padding the same options give a single time: Thai, Spanish and Japanese interval patterns dropped it (`0:00–1:00` for `00:00`). English and other languages whose single time is unpadded are unchanged.
- `formatDateRange` with `timeZoneName` labels each end with its own time zone name when the offset differs between the ends (a daylight-saving change: `1:00 AM EST – 4:00 AM EDT`), where it had put one label on both.
- `rangeSeparator(format, separator?)` in `@typedintl/core/intl` returns the mark a `Intl.NumberFormat` or `Intl.DateTimeFormat` writes between a range's ends (`–`, Japanese `～`, Korean `~`, without a word every end opens or closes with), for joining two ends formatted apart. It takes the `separator` option of `joinRange`.

Behaviour change: a Thai, Spanish or Japanese time range with `hour: "2-digit"` reads `00:00–01:00`, and a range across a daylight-saving change with `timeZoneName` has two labels.
