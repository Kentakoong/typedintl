import type { LookupPath } from "@typedintl/core";
import { formErrors } from "@typedintl/core/forms";
import type { Catalog } from "virtual:typedintl/catalogs";

export const cardError = formErrors<LookupPath<Catalog, "checkout.payment.card">>();
export const navError = formErrors<Catalog["common"]>();

export const expired = cardError("expired");
export const home = navError("nav.home");
