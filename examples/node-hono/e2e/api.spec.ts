import { editFile, expect, modeOf, sourceHolding, test } from "../../e2e/fixtures";

// The real server process (`node --import @typedintl/cli/register`), over HTTP: each namespace
// loads per request locale through the register hook's loaders.
const get = (language: string) => ({ headers: { "Accept-Language": language } });

test("answers in the request's locale, English and German", async ({ request }) => {
  expect(await (await request.get("/", get("en-US"))).json()).toEqual({
    locale: "en",
    message: "Hello, Ada!",
  });
  const de = await request.get("/", get("de-DE,de;q=0.9"));
  expect(await de.json()).toEqual({ locale: "de", message: "Hallo, Ada!" });
  expect(de.headers()["content-language"]).toBe("de");
});

test("ICU plurals follow the locale", async ({ request }) => {
  expect(await (await request.get("/api/cart?items=0", get("en"))).json()).toEqual({
    summary: "Your cart is empty",
  });
  expect(await (await request.get("/api/cart?items=3", get("de"))).json()).toEqual({
    summary: "3 Artikel in deinem Warenkorb",
  });
});

test("problems are localized from the errors namespace", async ({ request }) => {
  const taken = await request.post("/api/signup", {
    headers: { "Accept-Language": "de" },
    data: { email: "taken@example.com", password: "long-enough" },
  });
  expect(taken.status()).toBe(422);
  expect(taken.headers()["content-type"]).toContain("application/problem+json");
  expect(await taken.json()).toMatchObject({
    code: "validation.failed",
    title: "Validierung fehlgeschlagen",
    errors: [{ field: "email", code: "auth.email_taken", params: { email: "taken@example.com" } }],
  });
  const missing = await request.get("/api/credits/nobody", get("en"));
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toMatchObject({
    code: "credits.not_found",
    detail: "We could not find credit account nobody.",
  });
  const fehlt = await request.get("/api/credits/nobody", get("de"));
  expect(await fehlt.json()).toMatchObject({
    detail: "Wir haben das Guthabenkonto nobody nicht gefunden.",
  });
});

test("emails render in the recipient's locale", async ({ request }) => {
  const text = await (await request.get("/emails/welcome?name=Grace", get("de"))).text();
  expect(text).toContain("Willkommen bei Typed Shop, Grace");
  expect(text).toContain("3 Guthaben");
});

test("an edited language file is served after the watcher restarts", async ({ request }, info) => {
  test.skip(modeOf(info) !== "dev", "only `node --watch` reloads");
  const restore = editFile(sourceHolding('"Hallo, {name}!"'), "Hallo, {name}!", "Servus, {name}!");
  try {
    await expect
      .poll(
        async () => {
          const response = await request.get("/", get("de")).catch(() => undefined);
          return response?.ok() === true
            ? ((await response.json()) as { message: string }).message
            : "";
        },
        { timeout: 30_000 },
      )
      .toBe("Servus, Ada!");
  } finally {
    await restore();
  }
  await expect
    .poll(
      async () => {
        const response = await request.get("/", get("de")).catch(() => undefined);
        return response?.ok() === true
          ? ((await response.json()) as { message: string }).message
          : "";
      },
      { timeout: 30_000 },
    )
    .toBe("Hallo, Ada!");
});
