interface ImportMeta {
  glob(pattern: string): Record<string, () => Promise<unknown>>;
}

declare module "virtual:typedintl/catalogs" {
  const catalogs: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>>;
  export default catalogs;
}
