import { existsSync } from "node:fs";
import path from "node:path";
import { convertLanguageFile, jsonLanguageFile, type LanguageRole } from "./catalogs.js";
import { extensionStyle } from "./names.js";
import { inOrder, type RunState } from "./plan.js";
import { type NamespaceModule, targetOf } from "./project.js";
import type { Locator } from "./specifiers.js";

const JSON_EXT_RE = /\.json$/u;
const SPECIFIER_RE = /(?:from|import)\s*\(?\s*["']([^"']+)["']/gu;

/**
 * Convert a namespace's language files to the form of their role: the main language's (the
 * config's default locale) `export default defineMessages({ … })`, every other one's plain
 * `{ … } satisfies TranslationOf<typeof ns>` with `import type ns from "#locales/<namespace>"`. A
 * JSON file becomes a `.ts` module with the same words (the JSON goes once nothing imports it).
 *
 * @param module - The namespace.
 * @param state - The run.
 * @param locate - How a file imports the namespace.
 */
export async function convertModule(
  module: NamespaceModule,
  state: RunState,
  locate: Locator,
): Promise<void> {
  const { plan } = state;
  const owner = module.owner;
  if (!module.files.has(owner.defaultLocale) || module.namespace === "") return;
  const isMain = (locale: string): number => Number(locale === owner.defaultLocale);
  const files = [...module.files].toSorted(([left], [right]) => isMain(right) - isMain(left));
  await inOrder(files, async ([locale, file]) => {
    const code = await plan.read(file);
    const target = targetOf(file);
    const style = extensionStyle([...code.matchAll(SPECIFIER_RE)].map((match) => match[1] ?? ""));
    const main = locale === owner.defaultLocale;
    const role: LanguageRole = {
      main,
      namespace: module.namespace,
      specifier: locate(target, module, style, owner),
    };
    if (JSON_EXT_RE.test(file)) {
      if (existsSync(target)) {
        state.findings.push({
          file,
          message: `${path.basename(target)} exists next to it: the JSON file was left as it is`,
        });
        return;
      }
      plan.set(target, jsonLanguageFile(code, role), file);
      state.movedJson.set(file, target);
      return;
    }
    const result = convertLanguageFile(file, code, role);
    if (result.kind === "problem") state.findings.push({ file, message: result.message });
    if (result.kind !== "changed") return;
    plan.set(file, result.content);
    if (result.exportName !== undefined) state.exportNames.set(file, result.exportName);
  });
}
