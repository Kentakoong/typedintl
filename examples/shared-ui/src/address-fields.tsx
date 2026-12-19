"use client";

import type { WordsOf } from "@typedintl/core";
import { useTranslations } from "@typedintl/core/providers/react";
import { useState } from "react";
import address from "#locales/forms/address";

const MAX = 40;

/**
 * Address fields with their own nested namespace (`forms.address`, the file
 * `locales/forms/address/<locale>.ts`). `t.scope(address, "errors")` is a translator below a subtree.
 */
export function AddressFields() {
  // The app's `IntlProvider` supplies the locale; the package never creates an instance. Its
  // messages are ICU, which the hook cannot know without the app's `Register`: name it.
  const t = useTranslations<WordsOf<typeof address>, "icu">(address);
  const tError = t.scope(address, "errors");
  const [street, setStreet] = useState("");
  const [touched, setTouched] = useState(false);
  const error =
    street.trim().length === 0
      ? tError("required", { field: t("street") })
      : street.length > MAX
        ? tError("tooLong", { max: MAX })
        : "";
  return (
    <fieldset>
      <legend>{t("legend")}</legend>
      <label>
        {t("street")}
        <input
          value={street}
          onChange={(event) => setStreet(event.target.value)}
          onBlur={() => setTouched(true)}
        />
      </label>
      <p role="alert" data-testid="address-error">
        {touched ? error : ""}
      </p>
      <label>
        {t("city")}
        <input />
      </label>
    </fieldset>
  );
}
