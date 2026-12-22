import {
  expect,
  expectHotUpdate,
  hydrated,
  modeOf,
  sourceHolding,
  test,
  watchWaterfall,
} from "../../e2e/fixtures";

// Words only one locale's words hold.
const EN = ["Welcome back", "Go to checkout", "Your order", "Card number", "Shipping address"];
const DE_CHECKOUT = "Kartennummer";

test("the server renders Server and Client Components' words, and the browser hydrates them", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/de/kasse")).text();
  expect(html).toContain('lang="de"');
  for (const words of ["Kasse", "Zahlung", DE_CHECKOUT, "Lieferadresse", "Zur Kasse"]) {
    expect(html).toContain(words);
  }
  for (const words of EN) expect(html, `the HTML holds no "${words}"`).not.toContain(words);

  await page.goto("/de");

  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
  await expect(page.getByTestId("order-status")).toHaveText("Wartet auf Zahlung");
  await expect(page.getByTestId("last-order")).toHaveText("Zugestellt");
  await page.getByRole("button", { name: "Nachricht hinzufügen" }).click();
  await expect(page.getByText("2 neue Nachrichten")).toBeVisible();
  await page.getByRole("button", { name: "Nächster Schritt" }).click();
  await expect(page.getByTestId("order-status")).toHaveText("Unterwegs");
});

test("the proxy's redirect from a detected locale is not stored by caches", async ({ request }) => {
  const detected = await request.get("/checkout", {
    headers: { "Accept-Language": "de" },
    maxRedirects: 0,
  });
  expect(detected.status()).toBe(307);
  expect(new URL(detected.headers()["location"] ?? "", "http://localhost").pathname).toBe(
    "/de/kasse",
  );
  expect(detected.headers()["cache-control"]).toBe("no-store");
  expect(detected.headers()["vary"]).toContain("Accept-Language");
});

test("plural, select and rich text in English, and a switch to German that keeps the page", async ({
  page,
}) => {
  await page.goto("/en");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Welcome back, Ada" })).toBeVisible();
  await expect(page.getByText("1 new message")).toBeVisible();
  await expect(page.getByTestId("order-items")).toHaveText("2 items");
  await expect(page.getByTestId("order-status")).toHaveText("Waiting for payment");
  // A Server Component reads the shared package's namespace, imported through its `exports`.
  await expect(page.getByTestId("last-order")).toHaveText("Delivered");
  await expect(page.getByRole("link", { name: "terms of service" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Contact support" })).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("No new messages")).toBeVisible();

  await page.getByRole("link", { name: "Go to checkout" }).click();
  await expect(page).toHaveURL(/\/en\/checkout$/u);
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await page.getByRole("link", { name: "Deutsch" }).click();
  await expect(page).toHaveURL(/\/de\/kasse$/u);
  await expect(page.getByRole("heading", { name: "Kasse", exact: true })).toBeVisible();
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Lieferadresse" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
});

test("a German page loads only German words", async ({ page, scripts }) => {
  await page.goto("/de/kasse");
  await hydrated(page);
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  for (const words of EN) {
    expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
  }
});

test("a client navigation loads no words after the route's code", async ({ page, scripts }) => {
  await page.goto("/de");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const seen = await watchWaterfall(page, {
    isRoute: (body) =>
      body.includes("payment.card.label") &&
      !body.includes(DE_CHECKOUT) &&
      !body.includes("Card number"),
    isWords: (body) => body.includes(DE_CHECKOUT),
  });
  await page.getByRole("link", { name: "Zur Kasse" }).click();
  await expect(page).toHaveURL(/\/de\/kasse$/u);
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  // The words come with the page's RSC payload, or as a chunk requested beside the route's code
  // (a build prefetches the route's code before the click).
  const { routeRequested, wordsRequested, wordsBeforeRouteCode } = seen();
  if (routeRequested && wordsRequested) expect(wordsBeforeRouteCode).toBe(true);
  for (const words of EN) {
    expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
  }
});

test("form errors in a Client Component and the shared package's nested namespace", async ({
  page,
}) => {
  await page.goto("/de/kasse");
  await hydrated(page);
  await expect(page.getByText("Gib deine Kartennummer ein.")).toBeVisible();
  await page.getByLabel(DE_CHECKOUT).fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: "Jetzt bezahlen" }).click();
  await expect(page.getByText("Diese Karte ist vor 3 Tagen abgelaufen.")).toBeVisible();
  const street = page.getByLabel("Straße");
  await street.focus();
  await street.blur();
  await expect(page.getByTestId("address-error")).toHaveText("Straße fehlt noch.");
});

test("a route handler answers in the request's locale", async ({ request }) => {
  const de = await request.get("/api/greet", { headers: { "Accept-Language": "de" } });
  expect(await de.json()).toEqual({ locale: "de", message: "Willkommen zurück, Ada" });
  const en = await request.get("/api/greet", { headers: { "Accept-Language": "en-US" } });
  expect(await en.json()).toEqual({ locale: "en", message: "Welcome back, Ada" });
});

test("a route handler reads error facts from a registry that never loads the error client", async ({
  request,
}) => {
  const limit = await request.get("/api/error-facts?code=cart.limit");
  expect(await limit.json()).toEqual({
    known: true,
    facts: {
      code: "cart.limit",
      status: 409,
      retryable: false,
      surface: "field",
      origin: "server",
      params: { max: { type: "integer" } },
      extensions: { legacyNumericCodes: [3101], "x-acme": { legacyCode: 3002 } },
    },
    legacy: "cart.limit",
    vendorLegacy: "cart.limit",
    skew: [],
  });
  const busy = await request.get("/api/error-facts?code=cart.busy");
  expect((await busy.json()).facts).toMatchObject({ status: 503, retryable: true });
  const unknown = await request.get("/api/error-facts?code=cart.nope", {
    headers: { "Typedintl-Contract": "shop-api@2.0.0" },
  });
  expect(await unknown.json()).toEqual({
    known: false,
    facts: null,
    legacy: "cart.limit",
    vendorLegacy: "cart.limit",
    skew: [{ kind: "contract-skew", server: "shop-api@2.0.0", client: "shop-api@1.0.0" }],
  });
});

test.describe("hot module replacement", () => {
  test.beforeEach(({}, info) => {
    test.skip(!modeOf(info).startsWith("dev"), "HMR exists in dev only");
  });

  test("an edited language file of a Server Component shows without a reload", async ({ page }) => {
    await page.goto("/en");
    await hydrated(page);
    await expect(page.getByText("Your store at a glance.")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Your store at a glance."),
      from: "Your store at a glance.",
      to: "Your store, hot off the editor.",
    });
  });

  test("an edited German language file of a Client Component shows without a reload", async ({
    page,
  }) => {
    await page.goto("/de/kasse");
    await hydrated(page);
    await expect(page.getByText("Gib deine Kartennummer ein.")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Gib deine Kartennummer ein."),
      from: "Gib deine Kartennummer ein.",
      to: "Karte fehlt noch.",
    });
  });

  test("an edited language file of the shared package shows without a reload", async ({ page }) => {
    await page.goto("/de");
    await hydrated(page);
    await expect(page.getByText("Deine Bestellung")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Deine Bestellung", ["../shared-ui/src"]),
      from: "Deine Bestellung",
      to: "Deine heiße Bestellung",
    });
  });
});

test("a registry that loads on first use serves the suspending hook, server-rendered and hydrated", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/de/kasse")).text();
  expect(html).toContain("Du kannst höchstens 5 Artikel hinzufügen.");
  expect(html).toContain("Warenkorb voll");
  // Without `suspense` the server renders the generic copy; hydration matches it (the fixtures
  // fail a test on any console error, hydration mismatches included).
  expect(html).not.toContain("Du kannst höchstens 7 Artikel hinzufügen.");
  await page.goto("/de/kasse");
  await hydrated(page);
  await expect(page.getByTestId("cart-problem-live")).toContainText(
    "Du kannst höchstens 7 Artikel hinzufügen.",
  );
  await expect(page.getByTestId("cart-problem-live")).toContainText("Warenkorb voll");
  await page.goto("/en/checkout");
  await hydrated(page);
  await expect(page.getByTestId("cart-problem")).toContainText("You can add at most 5 items.");
  await expect(page.getByRole("heading", { name: "Cart is full" }).first()).toBeVisible();
  await expect(page.getByTestId("cart-problem-live")).toContainText("You can add at most 7 items.");
});
