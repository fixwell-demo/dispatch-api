import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ErrorDto } from '../../common/error.dto.js';
import type { Job, Technician } from '../../generated/prisma/client.js';
import { JobStatus, Trade } from '../../generated/prisma/enums.js';
import { CoordinatesDto } from '../../technicians/dto/technician.dto.js';

export class JobTechnicianDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class JobDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reference!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ enum: Trade })
  trade!: Trade;

  @ApiProperty()
  customerName!: string;

  @ApiProperty()
  address!: string;

  @ApiProperty({ type: CoordinatesDto })
  location!: CoordinatesDto;

  @ApiProperty({ enum: JobStatus })
  status!: JobStatus;

  @ApiProperty({ type: JobTechnicianDto, nullable: true })
  technician!: JobTechnicianDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledStart!: string | null;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** The 409 of a status change. For the OpenAPI document. */
export class StatusConflictDto extends ErrorDto {
  @ApiPropertyOptional({
    enum: JobStatus,
    isArray: true,
    description:
      'The statuses the job may go to now; absent when the technician is the obstacle',
  })
  allowed?: JobStatus[];
}

export type JobWithTechnician = Job & {
  technician: Pick<Technician, 'id' | 'name'> | null;
};

/** Field by field, so that a new column (or `companyId`) is never exposed. */
export function toJobDto(row: JobWithTechnician): JobDto {
  const { technician } = row;
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    trade: row.trade,
    customerName: row.customerName,
    address: row.address,
    location: { lat: row.lat, lng: row.lng },
    status: row.status,
    technician: technician && { id: technician.id, name: technician.name },
    scheduledStart: row.scheduledStart?.toISOString() ?? null,
    durationMinutes: row.durationMinutes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
