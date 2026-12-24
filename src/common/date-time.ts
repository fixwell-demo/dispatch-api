import { isISO8601, ValidateBy } from 'class-validator';

// ISO 8601 allows far more (week dates, no time, no offset) than `Date` or the
// database takes. The offset is required, so the server's time zone never
// decides what a value means, and the years are ones every layer can store.
const DATE_TIME =
  /^(19|20|21)\d\d-\d\d-\d\dT([01]\d|2[0-3]):\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/;

export const isIsoDateTime = (value: unknown): value is string =>
  typeof value === 'string' &&
  DATE_TIME.test(value) &&
  // Strict: 30 February is refused, where `Date` would roll it into March.
  isISO8601(value, { strict: true }) &&
  !Number.isNaN(Date.parse(value));

/** A date and time with an offset, such as 2026-12-24T09:30:00Z. */
export function IsIsoDateTime(): PropertyDecorator {
  return ValidateBy({
    name: 'isIsoDateTime',
    validator: {
      validate: isIsoDateTime,
      defaultMessage: (args) =>
        `${args?.property} must be an ISO 8601 date-time with Z or an offset`,
    },
  });
}
