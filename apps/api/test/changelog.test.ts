import { describe, expect, it } from "vitest";
import { parseChangelog } from "../src/modules/admin/changelog";

describe("changelog release notes", () => {
  it("extracts only the matching version section", () => {
    const result = parseChangelog(
      "## [2.4.0] - 2026-10-31\n\n### Fixed\n- Fixed role selection.\n\n## [2.3.0] - 2026-10-01\n- Older note.",
      "v2.4.0",
    );
    expect(result).toEqual({ version: "2.4.0", notes: "### Fixed\n- Fixed role selection." });
  });

  it("uses Unreleased notes until a matching release section exists", () => {
    expect(parseChangelog("## [Unreleased]\n- Safer deletes.", "2.4.0")).toEqual({
      version: "Unreleased",
      notes: "- Safer deletes.",
    });
  });

  it("falls back to the newest released notes when the running version has no section", () => {
    const markdown = "## [Unreleased]\n\n## [2.4.0] - 2026-10-31\n- Newest note.\n\n## [2.3.0] - 2026-10-01\n- Older note.";
    expect(parseChangelog(markdown, "2.5.0-dev")).toEqual({ version: "2.4.0", notes: "- Newest note." });
  });

  it("returns empty notes when no matching or Unreleased section exists", () => {
    expect(parseChangelog("# Changelog\nNo entries yet.", "2.4.0")).toEqual({ version: "2.4.0", notes: "" });
  });
});
