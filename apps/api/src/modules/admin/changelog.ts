export function parseChangelog(markdown: string, version: string) {
  const sections: { version: string; body: string[] }[] = [];
  let current: { version: string; body: string[] } | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^##\s+\[?([^\]]+)\]?(?:\s+-.*)?$/);
    if (heading) {
      current = { version: heading[1].trim(), body: [] };
      sections.push(current);
    } else {
      current?.body.push(line);
    }
  }

  const wanted = version.replace(/^v/, "");
  const exact = sections.find((entry) => entry.version === wanted);
  if (exact) return { version: exact.version, notes: exact.body.join("\n").trim() };

  const unreleased = sections.find((entry) => entry.version === "Unreleased");
  if (unreleased) {
    const notes = unreleased.body.join("\n").trim();
    if (notes) return { version: unreleased.version, notes };
  }

  // Development builds often report a version that has no section yet. Show the
  // newest released notes instead of an empty changelog.
  const newest = sections.find((entry) => entry.version !== "Unreleased");
  if (newest) return { version: newest.version, notes: newest.body.join("\n").trim() };

  return { version: wanted, notes: "" };
}
