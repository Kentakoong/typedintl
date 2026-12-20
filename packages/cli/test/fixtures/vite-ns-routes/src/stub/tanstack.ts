// What the routes use of `@tanstack/react-router` (the test aliases the package to this file):
// a route is its options and its id, as TanStack's routes are.
export const createFileRoute =
  (id: string) =>
  <TOptions extends object>(options: TOptions): { id: string; options: TOptions } => ({
    id,
    options,
  });

export const createRootRoute = <TOptions extends object>(
  options: TOptions,
): { id: string; options: TOptions } => ({ id: "__root__", options });
