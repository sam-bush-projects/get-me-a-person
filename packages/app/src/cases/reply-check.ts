// An automatic reply may hold only details it was given. Numbers written as words are not caught.
import { hasForbiddenNumber } from "./facts.js";

// Quotes, commas, `_` and `-` can be part of an address, so none of them splits a word.
const SPLIT = /[\s\p{Ps}\p{Pe}<>`|]+/u;
const DETAIL = /\p{Nd}|@|:\/\/|\.\p{L}{2}/u;
const NAME = /@|\.\p{L}{2}/u;
const PUNCTUATION = /^(?![%_-])\p{P}$/u;

// A loop, as a pattern anchored at the end alone would not be linear.
function trim(word: string) {
  let start = 0;
  let end = word.length;
  while (start < end && PUNCTUATION.test(word[start]!)) start++;
  while (end > start && PUNCTUATION.test(word[end - 1]!)) end--;
  return word.slice(start, end);
}

function words(text: string) {
  const plain = text.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  return plain.toLowerCase().split(SPLIT).map(trim);
}

export function unknownDetails(reply: string, sources: string[]) {
  const known = new Set(
    sources.flatMap(words).flatMap((word) => {
      const bare = word.replace(/[\p{Sc}%]/gu, "");
      // An address or a domain stays whole: the end of a longer one belongs to someone else.
      const parts = bare.split(/[/:]/).flatMap((p) => (NAME.test(p) ? p : [p, ...p.split("-")]));
      return [word, bare, ...parts];
    }),
  );
  const unknown = words(reply).filter((word) => DETAIL.test(word) && !known.has(word));
  return hasForbiddenNumber(reply) ? [...unknown, "a card or Social Security number"] : unknown;
}
