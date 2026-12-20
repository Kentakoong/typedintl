---
"@typedintl/core": patch
---

Behaviour change: the route helpers read hrefs as a page does.

- `withoutLocale` keeps an absolute `http(s)` URL's origin (`https://x.test/th/c?a` → `https://x.test/c?a`). Before, the URL was read as a path. Any other scheme is still a path.
- `withoutLocale` returns an empty href, or a `?query` or `#hash` alone, as it is. These stay relative to the page instead of becoming `/`.
- A run of slashes inside a path collapses to one in `withLocale`, `withoutLocale` and `match` (`/a//b` → `/a/b`), as the server's locale redirect already did.
