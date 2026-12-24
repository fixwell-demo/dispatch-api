import { HttpException } from '@nestjs/common';
import type { Job } from '../generated/prisma/client.js';
import type { NewRun } from '../runs/run-log.js';
import type { SlotListDto } from './dto/slot.dto.js';

/** What the run log is told about a search and a booking. */

type Told = Pick<NewRun, 'input' | 'output'>;

// Our own fixed texts; anything else could say what it should not.
export const refusalText = (error: unknown): string =>
  error instanceof HttpException ? error.message : 'failed';

export const slotsInput = (job: Job): string =>
  `slots for ${job.reference} (${job.trade}, ${job.durationMinutes} min)`;

const utcTime = (date: string) =>
  `${new Date(date).toISOString().slice(11, 16)} UTC`;

export function proposalsOutput({
  slots,
  estimated,
}: SlotListDto): Omit<Told, 'input'> {
  const shown = slots
    .slice(0, 3)
    .map(
      ({ start, driveMinutesBefore }) =>
        `${utcTime(start)} (${driveMinutesBefore} min drive)`,
    )
    .join(', ');
  const count = `${slots.length} proposals`;
  return {
    output: `${shown ? `${count}: ${shown}` : count}${estimated ? ', estimated' : ''}`,
  };
}

export const bookingInput = (job: Job, start: Date): string =>
  `book ${job.reference} ${utcTime(start.toISOString())}`;
