export function numberedLines(patch: string) {
  let left = 0,
    right = 0;
  return patch.split("\n").map((text) => {
    const hunk = text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      left = Number(hunk[1]);
      right = Number(hunk[2]);
      return { text, kind: "hunk", old: null, new: null };
    }
    if (text.startsWith("-"))
      return { text, kind: "del", old: left++, new: null };
    if (text.startsWith("+"))
      return { text, kind: "add", old: null, new: right++ };
    if (text.startsWith(" "))
      return { text, kind: "", old: left++, new: right++ };
    return { text, kind: "", old: null, new: null };
  });
}
