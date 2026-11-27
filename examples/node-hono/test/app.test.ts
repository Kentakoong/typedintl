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

interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  params?: Record<string, unknown>;
  detail?: string;
  errors?: { field: string; code: string; params?: Record<string, unknown> }[];
}

const post = (path: string, body: unknown, language: string) =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": language },
    body: JSON.stringify(body),
  });

async function problemOf(response: Response, status: number): Promise<Problem> {
  assert.equal(response.status, status);
  assert.match(response.headers.get("Content-Type") ?? "", /application\/problem\+json/);
  assert.equal(response.headers.get("Typedintl-Contract"), "shop-api@1.0.0");
  return (await response.json()) as Problem;
}

test("Zod issues become typed validation problems", async () => {
  const response = await post("/api/signup", { email: "nope", password: "short" }, "de");
  const body = await problemOf(response, 422);
  assert.equal(body.code, "validation.failed");
  assert.equal(body.title, "Validierung fehlgeschlagen");
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.deepEqual(body.errors, [
    { field: "email", code: "validation.format", params: { format: "email" } },
    { field: "password", code: "validation.min_length", params: { min: 8, unit: "characters" } },
  ]);
});

test("a taken email is a field problem with typed params", async () => {
  const response = await post(
    "/api/signup",
    { email: "taken@example.com", password: "long-enough" },
    "en",
  );
  const body = await problemOf(response, 422);
  assert.equal(body.code, "validation.failed");
  assert.deepEqual(body.errors, [
    { field: "email", code: "auth.email_taken", params: { email: "taken@example.com" } },
  ]);
});

test("a thrown problem keeps its status, code and params", async () => {
  const body = await problemOf(await get("/api/credits/zed"), 404);
  assert.equal(body.code, "credits.not_found");
  assert.deepEqual(body.params, { id: "zed" });
  assert.equal(body.type, "https://errors.example.com/credits.not_found");
  assert.equal(body.title, "Credit account not found");
  assert.equal(body.detail, "We could not find credit account zed.");
});

test("the title and detail follow Accept-Language", async () => {
  const response = await get("/api/credits/zed", { "Accept-Language": "de-DE,de;q=0.9" });
  const body = await problemOf(response, 404);
  assert.equal(response.headers.get("Content-Language"), "de");
  assert.equal(body.code, "credits.not_found"); // the code never changes
  assert.equal(body.title, "Guthabenkonto nicht gefunden");
  assert.equal(body.detail, "Wir haben das Guthabenkonto zed nicht gefunden.");
});

test("integer params stay numbers on the wire and drive ICU plurals", async () => {
  const response = await app.request("/api/credits/ada/spend?amount=5", {
    method: "POST",
    headers: { "Accept-Language": "en" },
  });
  const body = await problemOf(response, 402);
  assert.equal(body.code, "credits.insufficient");
  assert.deepEqual(body.params, { required: 5, balance: 3 });
  assert.equal(body.detail, "You need 5 credits; you have 3.");
});

test("unsupported languages fall back to the default locale", async () => {
  const response = await get("/api/credits/zed", { "Accept-Language": "ja" });
  const body = await problemOf(response, 404);
  assert.equal(response.headers.get("Content-Language"), "en");
  assert.equal(body.title, "Credit account not found");
});

test("unknown routes are the request.not_found problem", async () => {
  const body = await problemOf(await get("/nope", { "Accept-Language": "en" }), 404);
  assert.equal(body.code, "request.not_found");
  assert.equal(body.detail, "We could not find what you were looking for.");
});

test("a spend amount must be a positive integer", async () => {
  for (const amount of ["-1000", "abc", "1.5", "0"]) {
    const response = await app.request(`/api/credits/ada/spend?amount=${amount}`, {
      method: "POST",
    });
    const body = await problemOf(response, 422);
    assert.equal(body.code, "validation.failed");
    assert.equal(body.errors?.[0]?.field, "amount");
  }
  const balance = await get("/api/credits/ada");
  assert.deepEqual(await balance.json(), { id: "ada", balance: 3 });
});

test("a successful spend returns data, not a problem", async () => {
  const response = await app.request("/api/credits/ada/spend?amount=1", { method: "POST" });
  assert.deepEqual(await response.json(), { id: "ada", balance: 2 });
});

test("emails render with the recipient locale", async () => {
  const response = await get("/emails/welcome?name=Lena", { "Accept-Language": "de" });
  const text = await response.text();
  assert.match(text, /^Willkommen bei Typed Shop, Lena/);
  assert.match(text, /3 Guthaben/);
});
