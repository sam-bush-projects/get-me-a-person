// HTML to readable text, for an email with no plain part. Must stay linear on hostile input:
// an unclosed comment or block runs to the end once, and a tag stops at the next `<`.
const MARKUP =
  /<!--(?:-?>|[\s\S]*?(?:-->|$))|<(style|script|title)(?=[\s>])[\s\S]*?(?:<\/\1\b[^<>]*>|$)|<[a-z/!?][^<>]*>/gi;
const BREAKS =
  /^<\/?(address|article|aside|blockquote|br|caption|center|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)\b/i;
const CELL = /^<\/?t[dh]\b/i;
// One attribute. An unclosed quote runs to the end of the tag.
const ATTRIBUTE = /([^\s/>][^\s/=>]*)(?:\s*=\s*("[^"]*"?|'[^']*'?|[^\s>]*))?/g;
// Emails pad their preview line with invisible characters.
const VISIBLE = /[^\s\p{Cf}\u034f]/u;
const ENTITIES = new Map(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    zwnj: "\u200c",
    shy: "\u00ad",
    bull: "•",
    reg: "®",
    trade: "™",
    copy: "©",
    euro: "€",
    pound: "£",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
  }),
);

function decode(entity: string, name: string) {
  if (!name.startsWith("#")) return ENTITIES.get(name) ?? entity;
  const code = Number(name.replace(/^#x/i, "0x").replace("#", ""));
  const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return valid ? String.fromCodePoint(code) : entity;
}

// The first `href`, as in browsers. Read in turn, so none is found inside another value.
function linkTarget(tag: string) {
  for (const [, name, value = ""] of tag.slice("<a".length).matchAll(ATTRIBUTE)) {
    if (name!.toLowerCase() === "href") {
      return /^["']?(https?:[^"'\s>]+)/i.exec(value)?.[1] ?? "";
    }
  }
  return "";
}

export function htmlToText(source: string) {
  let link = "";
  const text = source.replace(/\s+/g, " ").replace(MARKUP, (tag) => {
    if (BREAKS.test(tag)) return "\n";
    if (CELL.test(tag)) return " ";
    // Each <a> sets its own target, so none is inherited from an earlier one.
    if (/^<a\b/i.test(tag)) link = /^<a[\s/]/i.test(tag) ? linkTarget(tag) : "";
    if (!/^<\/a\b/i.test(tag) || !link) return "";
    const target = ` (${link})`;
    link = "";
    return target;
  });
  const lines = text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, decode).split("\n");
  return lines
    .map((line) => line.trim())
    .filter((line) => VISIBLE.test(line))
    .join("\n");
}
