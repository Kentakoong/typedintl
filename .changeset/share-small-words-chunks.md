---
"@typedintl/cli": patch
---

The Vite plugin no longer makes a chunk per page for words that stay code. In an app with lazy pages each page used its own chunk per language, a few hundred bytes each; with 40 pages that was 80 tiny chunks, each named by the entry's loaders and gzipping poorly. The words of small pages now share chunks, in every language alike: namespaces that only lazy pages use, and whose files total under 6 KiB of source, are packed in order into chunks of at most 12 KiB, and the words only the entry reads are packed apart from them. A chunk's name comes from the groups it holds, so changing one page leaves the other chunks' names alone. A namespace the entry and the pages both use keeps a chunk of its own, so the entry never downloads a page's words, and a group of 6 KiB or more keeps its own chunk too. In a 40-page app with lazy pages this took the build from 126 to 48 chunks and 192 KB to 160 KB gzip. Words written to words files are unchanged.
