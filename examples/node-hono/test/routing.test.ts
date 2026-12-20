import assert from "node:assert/strict";
import { test } from "node:test";
import { clearLocaleCookie } from "@typedintl/core/server";
import { i18nMiddleware, type I18nEnv } from "@typedintl/core/server/hono";
import { Hono } from "hono";
import { i18n } from "../src/i18n.ts";

// A site under `/docs` whose pages start with the locale (`/docs/de/intro`), on a real Hono app.
const site = new Hono<I18nEnv<typeof i18n>>();
site.use(
  i18nMiddleware(i18n, {
    basePath: "/docs",
    redirect: true,
    ignoredPaths: ["/api"],
    preferred: (request) => request.headers.get("x-account-locale"),
  }),
);
site.get("/docs/:locale/intro", (c) => c.text(`intro in ${c.var.locale}`));
site.get("/docs/api/health", (c) => c.text(`ok in ${c.var.locale}`));
site.post("/docs/sign-out", (c) => {
  c.header("Set-Cookie", clearLocaleCookie());
  return c.body(null, 204);
});

const get = (path: string, headers: Record<string, string> = {}) => site.request(path, { headers });

test("a page without a locale redirects to the detected one under the base path", async () => {
  const response = await get("/docs/intro?ref=nav", { "Accept-Language": "de-CH,de;q=0.9" });
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), "http://localhost/docs/de/intro?ref=nav");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Vary") ?? "", /Accept-Language/);
});

test("a page that names its locale is served in it", async () => {
  const response = await get("/docs/de/intro", { "Accept-Language": "en" });
  assert.equal(await response.text(), "intro in de");
  assert.equal(response.headers.get("Content-Language"), "de");
});

test("the account's locale wins over the path", async () => {
  const response = await get("/docs/en/intro", { "x-account-locale": "de" });
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), "http://localhost/docs/de/intro");
});

test("ignored paths are never redirected, and the cookie can be cleared", async () => {
  const health = await get("/docs/api/health", { "Accept-Language": "de" });
  assert.equal(await health.text(), "ok in de");
  const signOut = await site.request("/docs/sign-out", { method: "POST" });
  assert.match(signOut.headers.get("Set-Cookie") ?? "", /^locale=; Max-Age=0;/);
});
