import { describe, expect, it } from "vitest";
import {
  changelogSection,
  compareVersions,
  distTagFor,
  planPackage,
  tarballName,
} from "./release-plan.js";

describe("release plan", () => {
  it("orders versions by semver precedence", () => {
    const sorted = [
      "1.0.0",
      "0.1.0",
      "0.1.0-beta.2",
      "0.1.0-beta.10",
      "0.1.0-alpha",
      "0.0.1-reserved.0",
      "0.1.1",
      "0.1.0-beta",
    ].toSorted(compareVersions);
    expect(sorted).toEqual([
      "0.0.1-reserved.0",
      "0.1.0-alpha",
      "0.1.0-beta",
      "0.1.0-beta.2",
      "0.1.0-beta.10",
      "0.1.0",
      "0.1.1",
      "1.0.0",
    ]);
  });

  it("keeps prereleases off latest and older lines off latest", () => {
    expect(distTagFor("0.1.0", undefined)).toBe("latest");
    // The reserved placeholder is replaced by the first real release.
    expect(distTagFor("0.1.0", "0.0.1-reserved.0")).toBe("latest");
    expect(distTagFor("0.2.0-beta.0", "0.1.0")).toBe("beta");
    expect(distTagFor("0.2.0-0", "0.1.0")).toBe("next");
    expect(distTagFor("0.2.0-beta.0", "0.1.0", "next")).toBe("next");
    expect(() => distTagFor("0.2.0-beta.0", "0.1.0", "latest")).toThrow("cannot be tagged");
    // A patch to an older line while 0.2.x is latest.
    expect(distTagFor("0.1.5", "0.2.0")).toBe("release-0.1");
    expect(distTagFor("0.2.1", "0.2.0")).toBe("latest");
  });

  it("finishes a partly done release and skips finished ones", () => {
    const pkg = { dir: "packages/cli", name: "@typedintl/cli", version: "0.1.0" };
    const fresh = planPackage(pkg, { versions: [], latest: undefined, hasRelease: false });
    expect(fresh).toMatchObject({
      tag: "@typedintl/cli@0.1.0",
      tarball: "typedintl-cli-0.1.0.tgz",
      distTag: "latest",
      onNpm: false,
      prerelease: false,
      // Only the main package's release is GitHub's "latest".
      githubLatest: false,
      notes: "@typedintl__cli.notes.md",
    });
    const published = planPackage(pkg, { versions: ["0.1.0"], latest: "0.1.0", hasRelease: false });
    expect(published).toMatchObject({ onNpm: true });
    expect(
      planPackage(pkg, { versions: ["0.1.0"], latest: "0.1.0", hasRelease: true }),
    ).toBeUndefined();
    expect(
      planPackage(
        { ...pkg, version: "0.0.0" },
        { versions: [], latest: undefined, hasRelease: false },
      ),
    ).toBeUndefined();
    const main = planPackage(
      { dir: "packages/typedintl", name: "@typedintl/core", version: "0.2.0-rc.1" },
      { versions: ["0.1.0"], latest: "0.1.0", hasRelease: false },
    );
    expect(main).toMatchObject({ distTag: "rc", prerelease: true, githubLatest: false });
  });

  it("names tarballs like pnpm pack and extracts changelog sections", () => {
    expect(tarballName("@typedintl/core", "0.1.0")).toBe("typedintl-core-0.1.0.tgz");
    const log = "# typedintl\n\n## 0.2.0\n\n### Minor Changes\n\n- b\n\n## 0.1.0\n\n- a\n";
    expect(changelogSection(log, "0.2.0")).toBe("### Minor Changes\n\n- b");
    expect(changelogSection(log, "0.1.0")).toBe("- a");
    expect(changelogSection(log, "0.3.0")).toBeUndefined();
  });
});
