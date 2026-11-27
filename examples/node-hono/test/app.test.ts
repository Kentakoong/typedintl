import assert from "node:assert/strict";
import { test } from "node:test";
import { app } from "../src/app.ts";

const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers });

test("detects the locale from Accept-Language and says so", async () => {
  const response = await get("/", { "Accept-Language": "de-DE,de;q=0.9,en;q=0.5" });
  assert.deepEqual(await response.json(), { locale: "de", message: "Hallo, Ada!" });
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.match(response.headers.get("Vary") ?? "", /Accept-Language/);
  assert.equal(response.headers.get("Set-Cookie"), null); // nothing was chosen explicitly
});

test("?lang= wins and is remembered in a cookie", async () => {
  const response = await get("/?lang=de", { "Accept-Language": "en" });
  assert.equal(((await response.json()) as { locale: string }).locale, "de");
  assert.match(response.headers.get("Set-Cookie") ?? "", /^locale=de;/);
  const next = await get("/", { Cookie: "locale=de", "Accept-Language": "en" });
  assert.equal(((await next.json()) as { locale: string }).locale, "de");
});

test("falls back to the default locale", async () => {
  const response = await get("/", { "Accept-Language": "ja" });
  assert.equal(((await response.json()) as { locale: string }).locale, "en");
});

test("ICU plurals follow the locale", async () => {
  const response = await get("/api/cart?items=1", { "Accept-Language": "de" });
  assert.deepEqual(await response.json(), { summary: "1 Artikel in deinem Warenkorb" });
});

test("validation errors are localized RFC 9457 problems", async () => {
  const response = await app.request("/api/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": "de" },
    body: JSON.stringify({ email: "nope", password: "short" }),
  });
  assert.equal(response.status, 422);
  assert.match(response.headers.get("Content-Type") ?? "", /application\/problem\+json/);
  const body = (await response.json()) as {
    title: string;
    "invalid-params": { name: string; message: string }[];
  };
  assert.equal(body.title, "Einige Felder sind ungültig.");
  assert.deepEqual(
    body["invalid-params"].map((field) => [field.name, field.message]),
    [
      ["email", "E-Mail hat ein ungültiges Format."],
      ["password", "Passwort muss mindestens 8 Zeichen lang sein."],
    ],
  );
});

test("unknown routes are localized problems too", async () => {
  const response = await get("/nope", { "Accept-Language": "en" });
  assert.equal(response.status, 404);
  assert.equal(
    ((await response.json()) as { title: string }).title,
    "We could not find what you were looking for.",
  );
});

test("emails render with the recipient locale", async () => {
  const response = await get("/emails/welcome?name=Lena", { "Accept-Language": "de" });
  const text = await response.text();
  assert.match(text, /^Willkommen bei Typed Shop, Lena/);
  assert.match(text, /3 Guthaben/);
});
