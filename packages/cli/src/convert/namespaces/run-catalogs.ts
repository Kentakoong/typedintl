import { existsSync } from "node:fs";
import path from "node:path";
import { namespaceKind } from "../../catalog/namespace-module.js";
import { withBundledOption } from "./bundled.js";
import {
  convertLanguageFile,
  jsonLanguageFile,
  type LanguageRole,
  oldCheckLeft,
} from "./catalogs.js";
import { importedSpecifiers } from "./imports.js";
import { extensionStyle } from "./names.js";
import { inOrder, type RunState } from "./plan.js";
import { type NamespaceModule, targetOf } from "./project.js";
import type { Locator } from "./specifiers.js";

const JSON_EXT_RE = /\.json$/u;
const OLD_CHECK =
  "still names LocaleShape, 0.3's check of a language file: `satisfies TranslationOf<…>` checks the words now, so remove it by hand";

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
  // A bundled namespace stays one when its main language changes: the option moves with the role.
  const sources = await Promise.all(files.map(([, file]) => plan.read(file)));
  const bundled = files.some(
    ([, file], at) =>
      !JSON_EXT_RE.test(file) && namespaceKind(sources[at] ?? "", file) === "bundled",
  );
  await inOrder(files, async ([locale, file]) => {
    const code = await plan.read(file);
    const target = targetOf(file);
    const style = extensionStyle(importedSpecifiers(file, code).map((entry) => entry.specifier));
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
    else if (!main) {
      const line = oldCheckLeft(file, code, result);
      if (line !== undefined) state.findings.push({ file, line, message: OLD_CHECK });
    }
    if (main && bundled) {
      const content = result.kind === "changed" ? result.content : code;
      plan.set(file, withBundledOption(file, content) ?? content);
    } else if (result.kind === "changed") plan.set(file, result.content);
    if (result.kind !== "changed") return;
    if (result.exportName !== undefined) state.exportNames.set(file, result.exportName);
  });
}
