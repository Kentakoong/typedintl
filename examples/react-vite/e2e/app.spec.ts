import {
  expect,
  expectHotUpdate,
  hydrated,
  modeOf,
  sourceHolding,
  test,
  watchWaterfall,
} from "../../e2e/fixtures";

// Words that only one locale's words chunks hold (the error contract's English titles live in the
// app bundle, so none of these comes from it).
const EN = ["Welcome back", "Go to checkout", "Your order"];
const DE_CHECKOUT = "Kartennummer";

test.describe("English visitor", () => {
  test.use({ locale: "en-US" });

  test("renders plural, select and rich text, then switches to German", async ({ page }) => {
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Welcome back, Ada" })).toBeVisible();
    // Plural (app namespace and shared package), select and rich text (shared package).
    await expect(page.getByText("1 new message")).toBeVisible();
    await expect(page.getByTestId("order-items")).toHaveText("1 item");
    await expect(page.getByTestId("order-status")).toHaveText("Waiting for payment");
    // The shared package's namespace, imported by the app through the package's `exports`.
    await expect(page.getByTestId("last-order")).toHaveText("Delivered");
    await expect(page.getByRole("link", { name: "terms of service" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Contact support" })).toBeVisible();
    await page.getByRole("button", { name: "Add a message" }).click();
    await expect(page.getByText("2 new messages")).toBeVisible();
    await expect(page.getByTestId("order-items")).toHaveText("2 items");
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("No new messages")).toBeVisible();
    await expect(page.getByTestId("order-items")).toHaveText("No items");
    await page.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByTestId("order-status")).toHaveText("On its way");

    await page.getByLabel("Language").selectOption("de");
    await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    // State survives the switch; only the words change.
    await expect(page.getByTestId("order-status")).toHaveText("Unterwegs");
    await expect(page.getByTestId("last-order")).toHaveText("Zugestellt");
    await expect(page.getByTestId("order-items")).toHaveText("Keine Artikel");
    await expect(page.getByRole("link", { name: "Nutzungsbedingungen" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Schreib dem Kundendienst" })).toBeVisible();

    // The choice is stored: a reload renders German straight away.
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
  });

  test("form errors from Zod and the API are translated and follow the locale", async ({
    page,
  }) => {
    await page.goto("/");
    await hydrated(page);
    await page.getByRole("button", { name: "Join" }).click();
    const email = page.locator('input[type="email"]');
    const password = page.locator('input[type="password"]');
    await email.fill("taken@example.com");
    await password.fill("short");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page.getByText("Must be at least 8 characters.")).toBeVisible();

    // The API answers with a typed problem: `auth.email_taken` on the email field.
    await password.fill("long-enough");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page.getByText("taken@example.com is already registered.")).toBeVisible();

    // Errors already on screen are translated again in the new locale.
    await page.getByLabel("Language").selectOption("de");
    await expect(page.getByText("taken@example.com ist bereits registriert.")).toBeVisible();
    await password.fill("kurz");
    await page.getByRole("button", { name: "Registrieren" }).click();
    await expect(page.getByText("Muss mindestens 8 Zeichen lang sein.")).toBeVisible();

    // A server error: the generic message from the second error namespace, with the {appName}
    // context param the browser fills in, and the retry words the form shows for that message.
    await password.fill("server-error");
    await page.getByRole("button", { name: "Registrieren" }).click();
    await expect(page.getByText("Bei Typed Shop ist etwas schiefgelaufen.")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Versuche es in einer Minute erneut.");
    await page.getByLabel("Sprache").selectOption("en");
    await expect(page.getByText("Something went wrong at Typed Shop.")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Try again in a minute.");
  });
});

test.describe("German visitor", () => {
  test.use({ locale: "de-DE" });

  test("loads only German words, and the checkout's only with the checkout", async ({
    page,
    scripts,
  }) => {
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Zur Kasse" })).toBeVisible();
    await expect(page.getByText("Deine Bestellung")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await scripts.holding("Willkommen zurück")).not.toHaveLength(0);
    for (const words of [...EN, DE_CHECKOUT]) {
      expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
    }
  });

  test("a lazy route's words load beside its code, not after it", async ({ page, scripts }) => {
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Willkommen zurück, Ada" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const seen = await watchWaterfall(page, {
      // The checkout component reads its keys; its words chunk holds the German words.
      isRoute: (body) =>
        body.includes("payment.card.label") &&
        !body.includes(DE_CHECKOUT) &&
        !body.includes("Card number"),
      isWords: (body) => body.includes(DE_CHECKOUT),
    });
    await page.getByRole("button", { name: "Zur Kasse" }).click();
    await expect(page.getByRole("heading", { name: "Kasse", exact: true })).toBeVisible();
    await expect(page.getByText("Kartennummer", { exact: true })).toBeVisible();
    await expect(page.getByText("3 Artikel im Warenkorb")).toBeVisible();
    expect(seen()).toEqual({
      routeRequested: true,
      wordsRequested: true,
      wordsBeforeRouteCode: true,
    });

    // The shared package's nested namespace (`forms.address`) and its `t.scope` subtree.
    await expect(page.getByRole("group", { name: "Lieferadresse" })).toBeVisible();
    await page.getByLabel("Straße").focus();
    await page.getByLabel("Straße").blur();
    await expect(page.getByTestId("address-error")).toHaveText("Straße fehlt noch.");
    await page.getByLabel("Straße").fill("x".repeat(41));
    await expect(page.getByTestId("address-error")).toHaveText("Höchstens 40 Zeichen.");

    for (const words of ["Card number", "Shipping address", ...EN]) {
      expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
    }
  });
});

test.describe("Swiss German visitor (a sparse locale)", () => {
  test.use({ locale: "de-CH" });

  test("renders its own words and its parent's for the rest, without English", async ({
    page,
    scripts,
  }) => {
    await page.goto("/");
    await hydrated(page);
    // `home` is translated for de-CH; `common` and the shared package's words come from `de`.
    await expect(page.getByRole("heading", { name: "Grüezi, Ada" })).toBeVisible();
    await expect(page.getByText("Dein Laden auf einen Blick.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Zur Kasse" })).toBeVisible();
    await expect(page.getByText("Deine Bestellung")).toBeVisible();
    await expect(page.getByLabel("Sprache")).toHaveValue("de-CH");
    await page.waitForLoadState("networkidle");
    expect(await scripts.holding("Grüezi")).not.toHaveLength(0);
    for (const words of EN) {
      expect(await scripts.holding(words), `no script holds "${words}"`).toHaveLength(0);
    }
    await page.getByRole("button", { name: "Zur Kasse" }).click();
    await expect(page.getByText("Kartennummer", { exact: true })).toBeVisible();
    expect(await scripts.holding("Card number")).toHaveLength(0);
  });
});

test.describe("hot module replacement", () => {
  test.beforeEach(({}, info) => {
    test.skip(modeOf(info) !== "dev", "HMR exists in dev only");
  });

  test("an edited English language file shows without a reload", async ({ page }) => {
    await page.goto("/");
    await hydrated(page);
    await expect(page.getByText("Your store at a glance.")).toBeVisible();
    await expectHotUpdate(page, {
      file: sourceHolding("Your store at a glance."),
      from: "Your store at a glance.",
      to: "Your store, hot off the editor.",
    });
  });

  test.describe("in German", () => {
    test.use({ locale: "de-DE" });

    test("an edited German language file shows without a reload", async ({ page }) => {
      await page.goto("/");
      await hydrated(page);
      await expect(page.getByText("Dein Shop auf einen Blick.")).toBeVisible();
      await expectHotUpdate(page, {
        file: sourceHolding("Dein Shop auf einen Blick."),
        from: "Dein Shop auf einen Blick.",
        to: "Dein Shop, frisch aus dem Editor.",
      });
    });

    test("an edited language file of the shared package shows without a reload", async ({
      page,
    }) => {
      await page.goto("/");
      await hydrated(page);
      await expect(page.getByText("Deine Bestellung")).toBeVisible();
      await expectHotUpdate(page, {
        file: sourceHolding("Deine Bestellung", ["../shared-ui/src"]),
        from: "Deine Bestellung",
        to: "Deine heiße Bestellung",
      });
    });
  });
});
