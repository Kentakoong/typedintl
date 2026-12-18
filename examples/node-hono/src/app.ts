import { i18nMiddleware, problemHandler, type I18nEnv } from "@typedintl/core/server/hono";
import { Hono } from "hono";
import * as z from "zod";
import { renderWelcomeEmail } from "./emails.ts";
import { i18n, problems } from "./i18n.ts";
import common from "./locales/en/common.ts";

const signUpSchema = z.object({ email: z.email(), password: z.string().min(8) });
const spendSchema = z.object({ amount: z.coerce.number().int().positive().default(1) });
const registered = new Set(["taken@example.com"]);
const credits = new Map([["ada", 3]]);

export const app = new Hono<I18nEnv<typeof i18n>>();

app.use(i18nMiddleware(i18n)); // c.var.locale, c.var.intl, c.var.t, Vary, Content-Language
app.onError(problemHandler(problems)); // every thrown problem becomes localized problem+json
app.notFound(() => {
  throw problems.problem("request.not_found");
});

app.get("/", async (c) => {
  // The `common` namespace in the request locale (loaded once per locale, then shared).
  const t = await c.var.intl.loadNamespace(common);
  return c.json({ locale: c.var.locale, message: t("greeting", { name: "Ada" }) });
});

app.get("/api/cart", async (c) => {
  const count = Number(c.req.query("items") ?? "0");
  const t = await c.var.intl.loadNamespace(common);
  return c.json({ summary: t("cart", { count }) });
});

app.post("/api/signup", async (c) => {
  const parsed = signUpSchema.safeParse(await c.req.json().catch(() => null));
  // Zod issues map onto registry codes: validation.format { format: "email" }, validation.min_length { min: 8 }, ...
  if (!parsed.success) throw problems.validation(parsed.error.issues);
  if (registered.has(parsed.data.email)) {
    throw problems.validation([
      problems.field("email", "auth.email_taken", { email: parsed.data.email }),
    ]);
  }
  return c.json({ ok: true }, 201);
});

app.get("/api/credits/:id", (c) => {
  const id = c.req.param("id");
  const balance = credits.get(id);
  if (balance === undefined) throw problems.problem("credits.not_found", { id });
  return c.json({ id, balance });
});

app.post("/api/credits/:id/spend", (c) => {
  const id = c.req.param("id");
  const balance = credits.get(id);
  if (balance === undefined) throw problems.problem("credits.not_found", { id });
  const parsed = spendSchema.safeParse(c.req.query());
  if (!parsed.success) throw problems.validation(parsed.error.issues);
  const required = parsed.data.amount;
  if (required > balance) throw problems.problem("credits.insufficient", { required, balance });
  credits.set(id, balance - required);
  return c.json({ id, balance: balance - required });
});

app.get("/emails/welcome", async (c) => {
  const email = await renderWelcomeEmail(c.var.intl, c.req.query("name") ?? "Ada", 3);
  return c.text(`${email.subject}\n\n${email.text}\n`);
});
