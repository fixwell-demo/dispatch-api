// Plain predicates, so that code without DTO decorators can share the rule.

// An unpaired surrogate. (With the `u` flag a proper pair is one character, not
// two.)
const LONE_SURROGATE = /\p{Cs}/u;
// Control characters (NUL, tab, newline) and the Unicode line separators.
const NOT_ONE_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
// Something other than spaces and invisible format characters.
const VISIBLE = /[^\p{Z}\p{Cf}]/u;

export const isWellFormed = (value: string): boolean =>
  !LONE_SURROGATE.test(value);

export const isOneLine = (value: string): boolean =>
  isWellFormed(value) && !NOT_ONE_LINE.test(value);

/** One line with something to see in it, at most `max` characters. */
export const isVisibleLine = (value: string, max: number): boolean =>
  isOneLine(value) &&
  VISIBLE.test(value) &&
  // Characters, not UTF-16 units.
  Array.from(value).length <= max;
