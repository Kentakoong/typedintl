---
"@typedintl/cli": patch
---

The Vite and Next.js plugins take `precompile: "client"`: only the browser build is precompiled. Server builds (Vite environments whose `consumer` is `"server"`, such as SSR or a Cloudflare Worker; Next.js's server compilations, read from webpack's `isServer` and Turbopack's `browser` rule condition) keep `@typedintl/core/syntax/icu` with its parser and register no IR, so they do not carry the precompiled messages of every locale. Their catalogs are still checked (an invalid ICU message or an unsafe key fails the build) and marked trusted. Use it when a server bundle has a size cap, as edge runtimes and Workers do: `typedintl({ precompile: "client" })`. Turbopack with Next 15 has no rule conditions and precompiles every compilation.
