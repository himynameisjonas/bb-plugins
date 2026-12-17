export function brief(body: string) {
  const clean = (s: string) =>
    s
      .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\*\*|`/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const sections = body
    .replace(/\r\n/g, "\n")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/^>.*$/gm, "")
    .split(/^#{1,6}\s+/m);
  const summary =
    sections.find((s) =>
      /^(summary|in short|why this PR exists|overview|what changed|vulnerability)\s*$/im.test(
        s.split("\n")[0],
      ),
    ) ?? sections.find((s) => s.trim());
  const text =
    summary === sections[0]
      ? summary
      : summary?.split("\n").slice(1).join("\n");
  const description = clean(
    (text || "").split(/^\s*(?:\||<details|\x60\x60\x60)/m)[0],
  );
  const boundary = description.slice(0, 395).lastIndexOf(". ");
  const excerpt =
    description.length <= 400
      ? description
      : boundary >= 140
        ? description.slice(0, boundary + 1)
        : description.slice(0, 395).replace(/\s+\S*$/, "") + "…";
  const guidance = sections.find((s) =>
    /^(review focus|what to review|notes for reviewers|reviewer notes)\s*\n/i.test(
      s,
    ),
  );
  const focus =
    guidance
      ?.split("\n")
      .slice(1)
      .join("\n")
      .split(/^(?:[-*]|\d+\.)\s+/m)
      .map(clean)
      .filter(Boolean)
      .slice(0, 5)
      .map((s) => s.slice(0, 600)) ?? [];
  return {
    excerpt,
    focus,
  };
}
