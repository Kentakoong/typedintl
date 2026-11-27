import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { IntlProvider } from "./i18n";
import { bootstrapLocale } from "./i18n/locale-storage";

const container = document.getElementById("root");
if (container === null) throw new Error("Missing #root element");

// Load the persisted locale first, then render: no flash of the default language.
void bootstrapLocale().then(() => {
  createRoot(container).render(
    <StrictMode>
      <IntlProvider>
        <App />
      </IntlProvider>
    </StrictMode>,
  );
});
