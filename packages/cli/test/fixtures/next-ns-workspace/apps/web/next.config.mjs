// The built plugin, as an app installs it (`@typedintl/cli/next`).
import { withTypedintl } from "../../../../../dist/next.js";

export default withTypedintl(
  // The app's language files are TypeScript; the type check is the test suite's, not the build's.
  { typescript: { ignoreBuildErrors: true } },
  { root: import.meta.dirname },
);
