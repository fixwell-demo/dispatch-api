import { ValidateBy } from 'class-validator';
import { isIsoDateTime } from '../../common/date-time.js';
import { Clock } from '../clock.js';

export const MAX_DAYS_AHEAD = 30;

/** Says nothing about what is not a date-time: its own rule reports that. */
export const NotTooFarAhead = (days = MAX_DAYS_AHEAD): PropertyDecorator =>
  ValidateBy({
    name: 'notTooFarAhead',
    validator: {
      validate: (value: unknown) =>
        !isIsoDateTime(value) ||
        Date.parse(value) - new Clock().now().getTime() <= days * 86_400_000,
      defaultMessage: (args) =>
        `${args?.property} must be at most ${days} days ahead`,
    },
  });
