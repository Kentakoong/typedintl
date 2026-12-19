/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime */
/* oxlint-disable typescript/no-unsafe-argument -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
import { emailFieldWords } from "@fixture/kit/email-field";
import forms from "@fixture/kit/locales/forms";
import { bundledWords } from "@typedintl/core/namespace";
import fatal from "#locales/fatal";
import home from "#locales/home";
import { Cart } from "../../components/cart.jsx";
import { describeNamespace, i18n } from "../../i18n.js";

export function generateStaticParams() {
  return [{ locale: "en" }, { locale: "de" }];
}

/**
 * A Server Component: the app's namespace, the kit's exported one and the kit's own import of it,
 * in the locale of the URL. The cart is a Client Component.
 */
/**
 * @param {{ params: Promise<{ locale: "en" | "de" }> }} props - The route's locale.
 * @returns {Promise<import("react").ReactElement>} The page.
 */
export default async function Page({ params }) {
  const { locale } = await params;
  const [tHome, tForms, tField] = await Promise.all([
    i18n.intl.loadNamespace(home, locale),
    i18n.intl.loadNamespace(forms, locale),
    i18n.intl.loadNamespace(emailFieldWords, locale),
  ]);
  return (
    <main>
      <h1 id="home">{tHome("title")}</h1>
      <p id="forms">{tForms("email.label")}</p>
      <p id="field">{tField("email.required")}</p>
      <p id="bundled-server">{bundledWords(fatal)[locale].title}</p>
      <p id="handles">{`${describeNamespace(home)} | ${describeNamespace(forms)}`}</p>
      <Cart locale={locale} />
    </main>
  );
}
