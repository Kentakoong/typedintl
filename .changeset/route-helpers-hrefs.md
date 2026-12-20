---
"@typedintl/core": patch
---

Behaviour change: the route helpers read hrefs as a page does.

- `withoutLocale` keeps an absolute `http(s)` URL's origin (`https://x.test/th/c?a` → `https://x.test/c?a`). Before, the URL was read as a path. So its output can now be another site: send a redirect to `withLocale(...)`, which always returns a path on this site, never to `withoutLocale` of a URL a visitor gave. Only an input that starts with `http://` or `https://` itself is a URL (`ht\ttps://…` and ` https://…` stay paths), and any other scheme is still a path.
- `withLocale.unsafe` returns an outside link as it is: one that starts with `http://`, `https://`, `mailto:` or `tel:` (`https://x.test/c` was `/th/https:/x.test/c`). Any other scheme (`javascript:`) is still a path. The typed `withLocale` always returns a path.
- `withoutLocale` returns an empty href, or a `?query` or `#hash` alone, as it is. These stay relative to the page instead of becoming `/`.
- A run of slashes inside a path collapses to one in `withLocale`, `withoutLocale` and `match` (`/a//b` → `/a/b`), as the server's locale redirect already did.
