import save from "@acme/kit/locales/labels/th";
import th from "@acme/text/locales/forms/th.ts";
import { icuArguments } from "@acme/text/src/string/icuArguments.ts";

console.log(icuArguments("{days} left").length, th.required, save.save);
