---
"@typedintl/cli": patch
---

The Vite plugin no longer makes a chunk per page for words that stay code. In a file-routed app each lazy page used its own chunk per language, a few hundred bytes each; with 40 pages that was 80 tiny chunks, each named by the entry's loaders and gzipping poorly. The words of small pages now share chunks, in every language alike: namespaces whose files total under 6 KiB of source are packed into chunks of about 12 KiB, those only the entry reads apart from those lazy pages read, so a page's words still load when the page does and never with the entry. A group of 6 KiB or more keeps its own chunk. In a 40-page app this took the build from 126 to 46 chunks and 192 KB to 160 KB gzip. Words written to words files are unchanged.
