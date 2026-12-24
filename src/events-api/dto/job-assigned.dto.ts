import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsObject,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { COMPANY_SLUG } from '../../auth/company-slug.js';
import { IsIsoDateTime } from '../../common/date-time.js';
import { IsEmailText } from '../../common/text.js';
import { CreateJobDto } from '../../jobs/dto/create-job.dto.js';

export class AssignedTechnicianDto {
  @ApiProperty({ format: 'email', example: 'jonah.penrose@example.com' })
  @IsEmailText()
  @MaxLength(254)
  email!: string;
}

export class JobAssignedDataDto {
  @ApiProperty({ pattern: COMPANY_SLUG.source, example: 'fixwell' })
  @Matches(COMPANY_SLUG)
  company!: string;

  @ApiProperty({ type: () => CreateJobDto })
  @IsObject()
  @ValidateNested()
  @Type(() => CreateJobDto)
  job!: CreateJobDto;

  @ApiProperty({ type: () => AssignedTechnicianDto })
  @IsObject()
  @ValidateNested()
  @Type(() => AssignedTechnicianDto)
  technician!: AssignedTechnicianDto;
}

/** `contracts/job.assigned.json`. */
export class JobAssignedEventDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ enum: ['job.assigned'] })
  @Equals('job.assigned')
  type!: 'job.assigned';

  @ApiProperty({ type: 'integer', enum: [1] })
  @Equals(1)
  version!: 1;

  @ApiProperty({ format: 'date-time' })
  @IsIsoDateTime()
  occurred_at!: string;

  @ApiProperty({ enum: ['ops-app'] })
  @Equals('ops-app')
  source!: 'ops-app';

  @ApiProperty({ type: () => JobAssignedDataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => JobAssignedDataDto)
  data!: JobAssignedDataDto;
}

export class EventAppliedDto {
  @ApiProperty({
    enum: ['applied', 'duplicate', 'superseded'],
    description:
      '`duplicate`: this event id was already answered. `superseded`: a newer event about the job was applied. Neither changes anything.',
  })
  status!: 'applied' | 'duplicate' | 'superseded';

  @ApiProperty({ format: 'uuid' })
  jobId!: string;
}
