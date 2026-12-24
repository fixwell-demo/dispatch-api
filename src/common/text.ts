import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { isEmail, ValidateBy, type ValidationOptions } from 'class-validator';
import { isOneLine, isVisibleLine, isWellFormed } from './single-line.js';

/**
 * `@IsEmail()` that answers false, rather than throwing, on broken text:
 * `isEmail` throws on an unpaired surrogate, and the database would store one as
 * U+FFFD.
 */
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
          typeof value === 'string' && isVisibleLine(value, max),
        defaultMessage: (args) =>
          `${args?.property} must be a single line of 1 to ${max} characters`,
      },
    }),
  );
}
