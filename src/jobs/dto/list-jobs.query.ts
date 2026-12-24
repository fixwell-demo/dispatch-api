import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsUUID, ValidateBy } from 'class-validator';
import { IsIsoDateTime, isIsoDateTime } from '../../common/date-time.js';
import { IfSent } from '../../common/if-sent.js';
import { PaginationQuery } from '../../common/pagination.dto.js';
import { JobStatus, Trade } from '../../generated/prisma/enums.js';

// Says nothing unless both ends are date-times: their own rule reports that.
const NotBeforeFrom = (): PropertyDecorator =>
  ValidateBy({
    name: 'notBeforeFrom',
    validator: {
      validate: (to: unknown, args) => {
        const from = (args?.object as ListJobsQuery | undefined)?.from;
        if (!isIsoDateTime(from) || !isIsoDateTime(to)) return true;
        return Date.parse(from) <= Date.parse(to);
      },
      defaultMessage: () => 'from must not be after to',
    },
  });

export class ListJobsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: JobStatus })
  @IfSent()
  @IsEnum(JobStatus)
  status?: JobStatus;

  @ApiPropertyOptional({ enum: Trade })
  @IfSent()
  @IsEnum(Trade)
  trade?: Trade;

  @ApiPropertyOptional({ format: 'uuid' })
  @IfSent()
  @IsUUID()
  technicianId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Scheduled at or after this. Leaves out jobs with no scheduled start. In a URL, encode `+` as `%2B`, or use `Z`.',
  })
  @IfSent()
  @IsIsoDateTime()
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Scheduled before this. Leaves out jobs with no scheduled start. In a URL, encode `+` as `%2B`, or use `Z`.',
  })
  @IfSent()
  @IsIsoDateTime()
  @NotBeforeFrom()
  to?: string;
}
