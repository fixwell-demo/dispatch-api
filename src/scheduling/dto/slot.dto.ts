import { ApiProperty } from '@nestjs/swagger';
import { JobTechnicianDto } from '../../jobs/dto/job.dto.js';
import type { ComingFrom, Proposal } from '../slots.js';

const COMING_FROM: ComingFrom[] = ['CURRENT_POSITION', 'PREVIOUS_JOB', 'BASE'];

export class SlotDto {
  @ApiProperty({ type: JobTechnicianDto })
  technician!: JobTechnicianDto;

  @ApiProperty({ format: 'date-time' })
  start!: string;

  @ApiProperty({ format: 'date-time' })
  end!: string;

  @ApiProperty({ type: 'integer', description: 'Rounded up' })
  driveMinutesBefore!: number;

  @ApiProperty({ enum: COMING_FROM })
  comingFrom!: ComingFrom;
}

export class SlotJobDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reference!: string;
}

export class SlotListDto {
  @ApiProperty({ type: SlotJobDto })
  job!: SlotJobDto;

  @ApiProperty({
    description:
      'True when a drive time is an estimate, not a routing server’s answer',
  })
  estimated!: boolean;

  @ApiProperty({
    type: [SlotDto],
    description: 'At most one per technician; empty when nobody can do it',
  })
  slots!: SlotDto[];
}

export function toSlotDto(proposal: Proposal): SlotDto {
  return {
    technician: {
      id: proposal.technicianId,
      name: proposal.technicianName,
    },
    start: proposal.start.toISOString(),
    end: proposal.end.toISOString(),
    driveMinutesBefore: Math.ceil(proposal.driveSecondsBefore / 60),
    comingFrom: proposal.comingFrom,
  };
}
