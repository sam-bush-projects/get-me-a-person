// Numbers the app must never hold or send.
const SSN = /(?<!\d)\d{3}[ .-]\d{2}[ .-]\d{4}(?!\d)/;

/** The Luhn check every card number passes. Most order numbers fail it. */
function passesLuhn(number: string) {
  const digits = [...number].reverse().map(Number);
  const sum = digits.reduce((total, d, i) => total + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d));
  return sum % 10 === 0;
}

/** Tries each run of whole digit groups, so an expiry or code beside a card can't hide it. */
function hasCard(text: string) {
  return (text.match(/\d+(?:[ .-]{1,2}\d+)*/g) ?? []).some((run) => {
    const groups = run.split(/\D+/);
    return groups.some((_, start) => {
      let number = "";
      for (let i = start; i < groups.length && number.length < 19; i++) {
        number += groups[i];
        if (/^[2-6]\d{12,18}$/.test(number) && passesLuhn(number)) return true;
      }
      return false;
    });
  });
}

export function hasForbiddenNumber(text: string) {
  return SSN.test(text) || hasCard(text);
}
