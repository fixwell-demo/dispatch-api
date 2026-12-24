/** What no line of the public log may hold, in the order it is looked for. */
const PATTERNS: [RegExp, string | ((found: string) => string)][] = [
  [/\bBearer\s+[^\s",;]+/gi, '[token]'],
  [/eyJ[\w-]*\.[\w-]*\.[\w-]*/g, '[token]'],
  // Hex or base64url: keys, secrets, ids.
  [/[\w-]{32,}/g, '[token]'],
  [
    /[^\s@<>()",;:]+@[^\s@<>()",;:]+\.\p{L}{2,}/gu,
    (email) =>
      `${String.fromCodePoint(email.codePointAt(0) ?? 42)}***@***${email.slice(email.lastIndexOf('.'))}`,
  ],
  // A number, capitalised words and a kind of street, then maybe the town.
  [
    /\b\d+[a-z]?\s+(?:\p{Lu}[\p{L}'-]*\s+){1,4}?(?:Avenue|Bank|Close|Court|Crescent|Drive|Green|Hollow|Lane|Lock|Orchard|Parade|Passage|Place|Quay|Reach|Rise|Road|Row|Sluice|Square|Stile|Street|Terrace|Walk|Way|Yard)\b(?:,\s*\p{Lu}\p{Ll}+)?/gu,
    '[address]',
  ],
  // The same with any other kind of street, told by the town after a comma.
  [
    /\b\d+[a-z]?\s+(?:\p{Lu}\p{Ll}+\s+){0,4}\p{Lu}\p{Ll}+,\s*\p{Lu}\p{Ll}+/gu,
    '[address]',
  ],
  [
    /(?<![\w-])(?:(?:\+?\d{1,3}[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-]))?\d{3}[.-]\d{4}(?![\w-])|(?<![\w-])\+?\d{10,11}(?![\w-])/g,
    (phone) => `***-**${phone.slice(-2)}`,
  ],
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Keeps the first character only of a longer word that starts plainly. */
function maskWord(word: string): string {
  const [first = '', ...rest] = word;
  const kept = rest.length > 0 && /[\p{L}\p{N}]/u.test(first) ? first : '*';
  return kept + '*'.repeat(rest.length);
}

/**
 * Takes out what looks personal or secret: tokens, e-mail addresses, street
 * addresses, phone numbers and the words of the names given. A name that is not
 * given cannot be told from other words, so no run is to carry one: the names
 * are a second line.
 */
export function mask(
  text: string,
  { names = [] }: { names?: string[] } = {},
): string {
  let masked = text;
  for (const [pattern, replacement] of PATTERNS) {
    masked = masked.replace(pattern, (found: string) =>
      typeof replacement === 'string' ? replacement : replacement(found),
    );
  }
  // Longest first, so that a word holding another is masked whole.
  const words = names
    .flatMap((name) => name.split(/\s+/))
    .filter(Boolean)
    .toSorted((a, b) => b.length - a.length);
  for (const word of words) {
    masked = masked.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'giu'),
      maskWord,
    );
  }
  return masked;
}
