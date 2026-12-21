import { execFileSync } from "node:child_process";
import {
  expect,
  expectHotUpdate,
  hydrated,
  modeOf,
  sourceHolding,
  test,
  watchWaterfall,
} from "../../e2e/fixtures";

// Words only one locale's words chunks hold.
const EN = ["Welcome back", "Go to checkout", "Your order", "Card number"];
const DE_CHECKOUT = "Kartennummer";

/** Asks the built server, freshly imported, for /de/checkout, and prints the HTML. */
const COLD_REQUEST = `
import { pathToFileURL } from "node:url";
const { default: server } = await import(pathToFileURL("dist/server/server.js").href);
const response = await server.fetch(new Request("http://localhost/de/checkout"));
process.stdout.write(await response.text(), () => process.exit(0));
`;

test("the server renders the page's words, and the browser hydrates them", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/de/checkout")).text();
  expect(html).toContain('lang="de"');
  for (const words of ["Kasse", DE_CHECKOUT, "Lieferadresse", "Zur Kasse"]) {
    expect(html).toContain(words);
  }
  expect(html).not.toContain("Card number");

  // No hydration warning (the console watch fails the test on one), and the page is interactive.
  await page.goto("/de");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
  await expect(page.getByTestId("order-status")).toHaveText("Wartet auf Zahlung");
  await page.getByRole("button", { name: "Nachricht hinzufügen" }).click();
  await expect(page.getByText("2 neue Nachrichten")).toBeVisible();
  await expect(page.getByTestId("order-items")).toHaveText("2 Artikel");
  await page.getByRole("button", { name: "Nächster Schritt" }).click();
  await expect(page.getByTestId("order-status")).toHaveText("Unterwegs");
});

test("a page whose path names no locale redirects to the detected locale's URL", async ({
  page,
  request,
}) => {
  const negotiated = await request.get("/checkout?step=2", {
    headers: { "Accept-Language": "de-AT,de;q=0.9" },
    maxRedirects: 0,
  });
  expect(negotiated.status()).toBe(307);
  expect(new URL(negotiated.headers()["location"] ?? "", "http://localhost").pathname).toBe(
    "/de/checkout",
  );
  expect(negotiated.headers()["location"]).toContain("?step=2");
  expect(negotiated.headers()["cache-control"]).toBe("no-store");
  expect(negotiated.headers()["vary"]).toContain("Accept-Language");

  // The cookie wins over Accept-Language, and a locale segment in another case is fixed for good.
  const fromCookie = await request.get("/", {
    headers: { Cookie: "locale=de", "Accept-Language": "en" },
    maxRedirects: 0,
  });
  expect(new URL(fromCookie.headers()["location"] ?? "", "http://localhost").pathname).toBe("/de");
  const upper = await request.get("/DE/checkout", { maxRedirects: 0 });
  expect(upper.status()).toBe(308);
  expect(new URL(upper.headers()["location"] ?? "", "http://localhost").pathname).toBe(
    "/de/checkout",
  );

  // The server function header, which any client can send, does not make a page skip the redirect:
  // Start itself says which requests are server function calls.
  const spoofed = await request.get("/checkout", {
    headers: { "x-tsr-serverFn": "true", "Accept-Language": "de" },
    maxRedirects: 0,
  });
  expect(spoofed.status()).toBe(307);
  expect(new URL(spoofed.headers()["location"] ?? "", "http://localhost").pathname).toBe(
    "/de/checkout",
  );

  // A path that names its locale is served, and the browser lands on the redirect's target.
  expect((await request.get("/de/checkout", { maxRedirects: 0 })).status()).toBe(200);
  await page.goto("/checkout");
  await hydrated(page);
  await expect(page).toHaveURL(/\/en\/checkout$/u);
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
});

test("plural, select and rich text in English, and a switch to German that keeps the route", async ({
  page,
}) => {
  await page.goto("/en");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Welcome back, Ada" })).toBeVisible();
  await expect(page.getByText("1 new message")).toBeVisible();
  await expect(page.getByTestId("order-items")).toHaveText("1 item");
  await expect(page.getByTestId("order-status")).toHaveText("Waiting for payment");
  await expect(page.getByRole("link", { name: "terms of service" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Contact support" })).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("No new messages")).toBeVisible();
  await expect(page.getByTestId("order-items")).toHaveText("No items");

  await page.getByRole("link", { name: "Go to checkout" }).click();
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  await page.getByRole("link", { name: "Deutsch" }).click();
  await expect(page).toHaveURL(/\/de\/checkout$/u);
  await expect(page.getByRole("heading", { name: "Kasse", exact: true })).toBeVisible();
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Lieferadresse" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page).toHaveTitle("Kasse");
});

test("a German page loads only German words", async ({ page, scripts }) => {
  await page.goto("/de/checkout");
  await hydrated(page);
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Lieferadresse" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await scripts.holding(DE_CHECKOUT)).not.toHaveLength(0);
  for (const words of EN) {
    expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
  }
});

test("a client navigation loads the route's words beside its code", async ({ page, scripts }) => {
  await page.goto("/de");
  await hydrated(page);
  await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await scripts.holding(DE_CHECKOUT), "the home page has no checkout words").toHaveLength(0);
  const seen = await watchWaterfall(page, {
    isRoute: (body) =>
      body.includes("payment.card.label") &&
      !body.includes(DE_CHECKOUT) &&
      !body.includes("Card number"),
    isWords: (body) => body.includes(DE_CHECKOUT),
  });
  await page.getByRole("link", { name: "Zur Kasse" }).click();
  await expect(page.getByRole("heading", { name: "Kasse", exact: true })).toBeVisible();
  await expect(page.getByText(DE_CHECKOUT, { exact: true })).toBeVisible();
  expect(seen()).toEqual({
    routeRequested: true,
    wordsRequested: true,
    wordsBeforeRouteCode: true,
  });
  for (const words of EN) {
    expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
  }
});

test("a route's head and loader read their words with no preload, on the server and in the browser", async ({
  page,
  request,
}) => {
  // The first request of a locale: the route loads what its head and loader read before they run.
  for (const [path, title, delivery] of [
    ["/de/checkout", "Kasse", "Versand in 2 Tagen."],
    ["/en/checkout", "Checkout", "Ships in 2 days."],
  ] as const) {
    const html = await (await request.get(path)).text();
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(delivery);
    expect(html).not.toMatch(/checkout\.delivery/u);
  }
  // A client navigation runs the loader and the head in the browser, which has no checkout words
  // yet: they load before the loader runs.
  await page.goto("/de");
  await hydrated(page);
  await expect(page).toHaveTitle("Willkommen zurück, Ada");
  await page.getByRole("link", { name: "Zur Kasse" }).click();
  await expect(page.getByText("Versand in 2 Tagen.")).toBeVisible();
  await expect(page).toHaveTitle("Kasse");
});

test("a server function loads a namespace in the page's locale", async ({ page }) => {
  await page.goto("/de/checkout");
  await hydrated(page);
  await page.getByRole("button", { name: "Lagerbestand prüfen" }).click();
  await expect(page.getByRole("status")).toHaveText("Nur noch 2 Kartenleser übrig.");
  await page.goto("/en/checkout");
  await hydrated(page);
  await page.getByRole("button", { name: "Check stock" }).click();
  await expect(page.getByRole("status")).toHaveText("Only 2 card readers left.");
});

test("form errors of the shared package's nested namespace follow the locale", async ({ page }) => {
  await page.goto("/en/checkout");
  await hydrated(page);
  const street = page.getByLabel("Street");
  await street.focus();
  await street.blur();
  await expect(page.getByTestId("address-error")).toHaveText("Street is required.");
  await page.getByRole("link", { name: "Deutsch" }).click();
  await expect(page.getByTestId("address-error")).toHaveText("Straße fehlt noch.");
});

test("a cold server's first page hints the page's words chunks, in its locale only", async ({
  page,
  request,
  scripts,
}, info) => {
  test.skip(modeOf(info) !== "build", "preload hints come from the client build's chunk map");
  // The built server in a process of its own: the request below is the first it ever answers.
  const html = execFileSync(process.execPath, ["--input-type=module", "-e", COLD_REQUEST], {
    encoding: "utf8",
  });
  const head = html.slice(0, html.indexOf("</head>"));
  // What the route's head and loader read outside React, on the first request: no key.
  expect(head).toContain("<title>Kasse</title>");
  expect(html).toContain("Versand in 2 Tagen.");
  const hrefs = [...head.matchAll(/<link rel="preload" as="fetch"[^>]* href="([^"]+)"/gu)].map(
    (match) => match[1] ?? "",
  );
  const hinted = await Promise.all(hrefs.map(async (href) => (await request.get(href)).text()));
  expect(
    hinted.some((code) => code.includes(DE_CHECKOUT)),
    "the checkout's words",
  ).toBe(true);
  expect(
    hinted.some((code) => code.includes("Sprache")),
    "the layout's words",
  ).toBe(true);
  expect(
    hinted.some((code) => code.includes("Lieferadresse")),
    "the shared package's",
  ).toBe(true);
  for (const words of EN) {
    expect(
      hinted.some((code) => code.includes(words)),
      `no hint holds "${words}"`,
    ).toBe(false);
  }

  // The browser fetches each of them with the page, and nothing English.
  await page.goto("/de/checkout");
  await hydrated(page);
  const loaded = (await scripts.all()).map((script) => new URL(script.url).pathname);
  for (const href of hrefs) expect(loaded).toContain(new URL(href, "http://x").pathname);
  for (const words of EN) {
    expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
  }
});

test.describe("hot module replacement", () => {
  test.beforeEach(({}, info) => {
    test.skip(modeOf(info) !== "dev", "HMR exists in dev only");
  });

  test("an edited English language file shows without a reload", async ({ page }) => {
    await page.goto("/en");
    await hydrated(page);
    await expect(page.getByText("Your store at a glance.")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Your store at a glance."),
      from: "Your store at a glance.",
      to: "Your store, hot off the editor.",
    });
  });

  test("an edited German language file shows without a reload", async ({ page }) => {
    await page.goto("/de");
    await hydrated(page);
    await expect(page.getByText("Dein Shop auf einen Blick.")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Dein Shop auf einen Blick."),
      from: "Dein Shop auf einen Blick.",
      to: "Dein Shop, frisch aus dem Editor.",
    });
  });

  test("an edited language file of the shared package shows without a reload", async ({ page }) => {
    await page.goto("/de/checkout");
    await hydrated(page);
    await expect(page.getByRole("group", { name: "Lieferadresse" })).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding('legend: "Lieferadresse"', ["../shared-ui/src"]),
      from: "Lieferadresse",
      to: "Wohin damit",
    });
  });
});

test("a component that only calls useErrorClient gets the registry and the error messages, server-rendered and hydrated", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/de/checkout")).text();
  expect(html).toContain("Du kannst höchstens 5 Artikel hinzufügen.");
  expect(html).toContain("Warenkorb voll");
  // Without `suspense` the server renders the generic copy; hydration matches it (the fixtures
  // fail a test on any console error, hydration mismatches included).
  expect(html).not.toContain("Du kannst höchstens 7 Artikel hinzufügen.");
  await page.goto("/en/checkout");
  await hydrated(page);
  await expect(page.getByTestId("cart-problem")).toContainText("You can add at most 5 items.");
  await expect(page.getByTestId("cart-problem")).toContainText("Cart is full");
  await expect(page.getByTestId("cart-problem-live")).toContainText("You can add at most 7 items.");
});

test("a page in another language hints its bundled words, which the browser fetches with the entry", async ({
  page,
  request,
}, info) => {
  test.skip(modeOf(info) !== "build", "preload hints come from the client build's chunk map");
  const FATAL_DE = "Da ist etwas schiefgelaufen.";
  const hintsOf = async (path: string): Promise<string[]> => {
    const html = await (await request.get(path)).text();
    const head = html.slice(0, html.indexOf("</head>"));
    return [...head.matchAll(/<link rel="modulepreload"[^>]* href="([^"]+)"/gu)].map(
      (match) => match[1] ?? "",
    );
  };
  const holding = async (hrefs: readonly string[]): Promise<string[]> => {
    const bodies = await Promise.all(
      hrefs.map(async (href) => ({ href, body: await (await request.get(href)).text() })),
    );
    return bodies.filter(({ body }) => body.includes(FATAL_DE)).map(({ href }) => href);
  };
  // The German page hints the chunk of the German words; the English page (the main language,
  // which the entry holds) hints no chunk of them.
  const hinted = await holding(await hintsOf("/de"));
  expect(hinted).toHaveLength(1);
  expect(await holding(await hintsOf("/en"))).toEqual([]);

  // Every other script is held back until the hinted chunk was asked for: no code of the app has
  // run by then, so the request is the hint's. Left to the app, it would come after the entry.
  const asked: string[] = [];
  let seen: (() => void) | undefined;
  const hintFetched = new Promise<void>((resolve) => {
    seen = resolve;
  });
  let early = true;
  await page.route("**/*.js", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === hinted[0]) {
      asked.push(url.pathname);
      seen?.();
      return route.fallback();
    }
    const timedOut = await Promise.race([
      hintFetched.then(() => false),
      new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(true), 5000);
      }),
    ]);
    if (timedOut) early = false;
    return route.fallback();
  });
  await page.goto("/de");
  await hydrated(page);
  expect(early, "the bundled words were requested before any script arrived").toBe(true);
  // And once: the app's own load of them reuses the hinted request.
  expect(asked).toEqual([hinted[0]]);
});
