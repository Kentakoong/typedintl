import { href } from "react-router";
import orders from "#locales/orders";
import { i18n, type Locale } from "../i18n";

// A React Router route module: its loader and its meta read outside components.
export function loader({ params }: { params: { lang: Locale } }) {
  return Promise.resolve({
    count: i18n.forLocale(params.lang).t.scope(orders)("count", { count: "3" }),
  });
}

// What the browser runs instead of the server's loader (React Router's own split).
export const clientLoader = ({ params }: { params: { lang: Locale } }) => loader({ params });

export function meta({ params }: { params: { lang: Locale } }) {
  return [{ title: i18n.forLocale(params.lang).t.scope(orders)("title") }];
}

export default function Orders(): string {
  return href("/orders");
}
