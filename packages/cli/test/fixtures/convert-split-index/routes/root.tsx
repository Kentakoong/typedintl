import { namespacePreloadLinks } from "@typedintl/core/split/chunks";

// A TanStack root route's head (outside the tsconfig: the fixture has no router types).
export const route = {
  head: ({ match }: { match: { context: { namespaces: never } } }) => ({
    links: [...namespacePreloadLinks(match.context.namespaces)],
  }),
};
