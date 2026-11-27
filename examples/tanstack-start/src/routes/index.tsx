import { createFileRoute, redirect } from "@tanstack/react-router";
import { getDetectedLocale } from "../server-fns";

// `/` has no locale: send the visitor to the locale the middleware detected.
export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const locale = await getDetectedLocale();
    throw redirect({ to: "/$locale", params: { locale } });
  },
});
