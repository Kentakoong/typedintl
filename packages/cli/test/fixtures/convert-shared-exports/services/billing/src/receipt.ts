// A service with no typedintl config, that Node runs: it reads the words as plain data.
import labels from "@acme/kit/locales/labels/en";
import thaiLabels from "@acme/kit/locales/labels/th";
import forms from "@acme/text/locales/forms/en.ts";

const wordsOf = (catalog: unknown): string => Object.values(catalog as object).join("|");

export const receipt = (): string[] => [labels.save, thaiLabels.save, wordsOf(forms)];

console.log(JSON.stringify(receipt()));
