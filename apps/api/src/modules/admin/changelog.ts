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
  const section = sections.find((entry) => entry.version === wanted) ?? sections.find((entry) => entry.version === "Unreleased");
  return { version: section?.version ?? wanted, notes: section?.body.join("\n").trim() ?? "" };
}
