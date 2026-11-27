import { Hono } from "hono";
import * as z from "zod";
import { renderWelcomeEmail } from "./emails.ts";
import { localeMiddleware, type AppEnv } from "./middleware/locale.ts";
import { problem } from "./problem.ts";

const signUpSchema = z.object({ email: z.email(), password: z.string().min(8) });

export const app = new Hono<AppEnv>();

app.use(localeMiddleware);

app.get("/", (c) => {
  const { t } = c.var.intl;
  return c.json({ locale: c.var.locale, message: t("common.greeting", { name: "Ada" }) });
});

app.get("/api/cart", (c) => {
  const count = Number(c.req.query("items") ?? "0");
  const { t } = c.var.intl;
  return c.json({ summary: t("common.cart", { count }) });
});

app.post("/api/signup", async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = signUpSchema.safeParse(body);
  // Zod issues go straight to the resolver: `errors.validation.<code>` with `{field}` labels.
  if (!parsed.success) return problem(c, { issues: parsed.error.issues }, 422);
  return c.json({ ok: true }, 201);
});

app.get("/emails/welcome", (c) => {
  const email = renderWelcomeEmail(c.var.intl, c.req.query("name") ?? "Ada", 3);
  return c.text(`${email.subject}\n\n${email.text}\n`);
});

app.get("/api/credits/:id", (c) => problem(c, { status: 404 }));

app.notFound((c) => problem(c, { status: 404 }));
app.onError((error, c) => {
  console.error(error);
  return problem(c, { status: 500 });
});
