import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { i18n, IntlProvider } from "./i18n";

const container = document.getElementById("root");
if (container === null) throw new Error("Missing #root element");

// ready() activates the stored or browser locale first, so the UI never flashes English.
// From then on every locale change is stored and <html lang> follows it.
void i18n.ready().then(() => {
  createRoot(container).render(
    <StrictMode>
      <IntlProvider>
        <App />
      </IntlProvider>
    </StrictMode>,
  );
});
