import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { isEmail, ValidateBy, type ValidationOptions } from 'class-validator';

// An unpaired surrogate. `isEmail` throws on one, and the database would store
// it as U+FFFD. (With the `u` flag a proper pair is one character, not two.)
const LONE_SURROGATE = /\p{Cs}/u;
// Control characters (NUL, tab, newline) and the Unicode line separators.
const NOT_ONE_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
// Something other than spaces and invisible format characters.
const VISIBLE = /[^\p{Z}\p{Cf}]/u;

export const isWellFormed = (value: string): boolean =>
  !LONE_SURROGATE.test(value);

const isOneLine = (value: string): boolean =>
  isWellFormed(value) && !NOT_ONE_LINE.test(value);

/** `@IsEmail()` that answers false, rather than throwing, on broken text. */
export function IsEmailText(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isEmailText',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && isWellFormed(value) && isEmail(value),
        defaultMessage: (args) => `${args?.property} must be an email`,
      },
    },
    options,
  );
}

/**
 * One line of visible text, 1 to `max` characters. Spaces around it are
 * trimmed off before the length is counted and before the value is stored.
 */
export function IsSingleLineText(max: number): PropertyDecorator {
  return applyDecorators(
    // Left as sent when it is going to be refused: trim() drops line breaks.
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' && isOneLine(value) ? value.trim() : value,
    ),
    ValidateBy({
      name: 'isSingleLineText',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          isOneLine(value) &&
          VISIBLE.test(value) &&
          // Characters, not UTF-16 units.
          Array.from(value).length <= max,
        defaultMessage: (args) =>
          `${args?.property} must be a single line of 1 to ${max} characters`,
      },
    }),
  );
}
