// Numbers the app must never hold or send.
// Between digit groups: up to 3 of white space, a dash, a dot or an invisible formatting character.
const GAP = String.raw`[\s\p{Pd}\p{Cf}\u2212.]{1,3}`;
const SSN = new RegExp(String.raw`(?<!\d)\d{3}${GAP}\d{2}${GAP}\d{4}(?!\d)`, "u");
const DIGIT_RUNS = new RegExp(String.raw`\d+(?:${GAP}\d+)*`, "gu");
const LINE_BREAK = /[\n\u2028\u2029]/;
// Across lines only a card's own grouping counts: phone numbers and dates there are harmless.
const CARD_GROUPS = /^\d{4}\D+(?:\d{4}\D+\d{4}\D+\d{4}|\d{6}\D+\d{5})$/;

/** The Luhn check every card number passes. Most order numbers fail it. */
function passesLuhn(number: string) {
  const digits = [...number].reverse().map(Number);
  const sum = digits.reduce((total, d, i) => total + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d));
  return sum % 10 === 0;
}

/** Tries each run of whole digit groups, so an expiry or code beside a card can't hide it. */
function hasCard(text: string) {
  return (text.match(DIGIT_RUNS) ?? []).some((run) => {
    const parts = run.match(/\d+|\D+/g) ?? []; // digit groups and the gaps between them
    return parts.some((_, start) => {
      let part = "";
      let number = "";
      for (let i = start; i < parts.length && number.length < 19; i++) {
        part += parts[i];
        if (/\D/.test(parts[i]!)) continue;
        number += parts[i];
        if (!/^[2-6]\d{12,18}$/.test(number) || !passesLuhn(number)) continue;
        if (!LINE_BREAK.test(part) || CARD_GROUPS.test(part)) return true;
      }
      return false;
    });
  });
}

export function hasForbiddenNumber(text: string) {
  return SSN.test(text) || hasCard(text);
}
