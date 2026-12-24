import { ValidateIf } from 'class-validator';

/**
 * For an optional field that must not be null. Not `@IsOptional()`: that lets
 * null through to the database.
 */
export const IfSent = (): PropertyDecorator =>
  ValidateIf((_dto, value) => value !== undefined);
