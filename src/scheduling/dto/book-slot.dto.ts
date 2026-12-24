import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateBy } from 'class-validator';
import { IsIsoDateTime, isIsoDateTime } from '../../common/date-time.js';
import { HORIZON_DAYS, SLOT_STEP_MINUTES } from '../slots.js';
import { MAX_DAYS_AHEAD, NotTooFarAhead } from './not-too-far-ahead.js';

/** Whatever can be proposed: the latest `after`, then the whole search. */
const MAX_BOOKING_DAYS_AHEAD = MAX_DAYS_AHEAD + HORIZON_DAYS;

const OnSlotStep = (): PropertyDecorator =>
  ValidateBy({
    name: 'onSlotStep',
    validator: {
      validate: (value: unknown) =>
        !isIsoDateTime(value) ||
        Date.parse(value) % (SLOT_STEP_MINUTES * 60_000) === 0,
      defaultMessage: () =>
        `start must be on a ${SLOT_STEP_MINUTES} minute boundary`,
    },
  });

export class BookSlotDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  technicianId!: string;

  @ApiProperty({
    format: 'date-time',
    description: `On a ${SLOT_STEP_MINUTES} minute boundary, at most ${MAX_BOOKING_DAYS_AHEAD} days ahead.`,
  })
  @IsIsoDateTime()
  @OnSlotStep()
  @NotTooFarAhead(MAX_BOOKING_DAYS_AHEAD)
  start!: string;
}
