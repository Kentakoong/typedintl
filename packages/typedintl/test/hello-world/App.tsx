/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime */
import { IntlProvider, useTranslations } from "./i18n";
function Hello() {
  const t = useTranslations();
  return <p>{t("hello", { name: "Ada" })}</p>;
}
export const App = () => (
  <IntlProvider>
    <Hello />
  </IntlProvider>
);
