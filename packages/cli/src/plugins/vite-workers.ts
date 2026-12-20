import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Environment } from "vite";

// A server build for Cloudflare Workers: the environment resolves packages with the `workerd`
// condition, as `@cloudflare/vite-plugin` sets it (and any Workers build should). Such a build
// reads its words from the Worker's static assets by itself (`serverWords: "auto"`), through the
// assets binding its config names.

/**
 * The Wrangler config files, in the order `@cloudflare/vite-plugin` 1.x reads them. Read only to
 * decide, before the build, whether a Worker can read its static assets; the end of the build
 * checks the config the plugin resolved (see `checkBinding` in vite-server-words.ts).
 */
const CONFIG_FILES = ["wrangler.json", "wrangler.jsonc", "wrangler.toml"] as const;

/**
 * The assets binding of a config's text, by its form: `"assets": { "binding": "ASSETS" }` (JSON),
 * `[assets]` then `binding = "ASSETS"`, or `assets = { binding = "ASSETS" }` (TOML).
 */
const BINDING_RES: readonly RegExp[] = [
  /["']?assets["']?\s*[:=]\s*\{[^{}]*?["']?binding["']?\s*[:=]\s*["'`]([$A-Z_a-z][\w$]*)["'`]/su,
  /^\s*\[\s*assets\s*\][^[]*?^\s*binding\s*=\s*["']([$A-Z_a-z][\w$]*)["']/msu,
];

/** Whether a server build is for the Workers runtime. */
export const isWorkersBuild = (environment: Pick<Environment, "config">): boolean =>
  environment.config.consumer === "server" &&
  environment.config.resolve.conditions.includes("workerd");

/** What a Workers build knows of its assets binding. */
export type AssetsBinding =
  /**
   * The binding's name: the config names it, or there is no Wrangler config (`ASSETS`, the usual
   * one, which the end of the build checks against the config the plugin resolved).
   */
  | { readonly name: string; readonly config: string | undefined }
  /** A config that names no assets binding: the Worker cannot read its static assets. */
  | { readonly name: undefined; readonly config: string };

/** The binding most Workers name, and the one to assume when no config is found. */
export const DEFAULT_BINDING = "ASSETS";

/**
 * The static assets binding of the Worker built from `root`, read from its config file.
 *
 * @param root - Vite's root, where the Worker's config is.
 * @returns The binding's name, or the config that names none.
 */
export async function assetsBindingOf(root: string): Promise<AssetsBinding> {
  const texts = await Promise.all(
    CONFIG_FILES.map((name) =>
      readFile(path.join(root, name), "utf8").then(
        (text) => text,
        () => undefined,
      ),
    ),
  );
  const at = texts.findIndex((text) => text !== undefined);
  if (at === -1) return { name: DEFAULT_BINDING, config: undefined };
  const config = path.join(root, CONFIG_FILES[at] ?? "");
  const text = texts[at] ?? "";
  for (const re of BINDING_RES) {
    const found = re.exec(text)?.[1];
    if (found !== undefined) return { name: found, config };
  }
  return { name: undefined, config };
}

/**
 * The path the client build's files are served under, as the assets binding is asked for them:
 * the path of Vite's `base`, and `/` for a relative one.
 *
 * @param base - Vite's `base`.
 * @returns The path, with a leading and a trailing `/`.
 */
export function assetsBase(base: string): string {
  let pathname: string;
  try {
    pathname = new URL(base, "https://assets.invalid/").pathname;
  } catch {
    return "/";
  }
  return pathname.endsWith("/") ? pathname : `${pathname}/`;
}
