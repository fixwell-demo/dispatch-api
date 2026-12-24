import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { JobStatus } from '../../generated/prisma/enums.js';

// UNASSIGNED is never returned to, and ASSIGNED is reached by assigning.
const TARGETS: JobStatus[] = [
  JobStatus.EN_ROUTE,
  JobStatus.IN_PROGRESS,
  JobStatus.COMPLETED,
  JobStatus.CANCELLED,
];

export class ChangeJobStatusDto {
  @ApiProperty({ enum: TARGETS })
  @IsIn(TARGETS)
  status!: JobStatus;
}
