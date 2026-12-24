import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import { IsIsoDateTime } from '../../common/date-time.js';
import { IfSent } from '../../common/if-sent.js';
import { NotTooFarAhead } from './not-too-far-ahead.js';

export class ListSlotsQuery {
  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'No slot starts before this. Default, and at the least, 5 minutes from now; at most 30 days ahead. In a URL, encode `+` as `%2B`, or use `Z`.',
  })
  @IfSent()
  @IsIsoDateTime()
  @NotTooFarAhead()
  after?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 10,
    default: 3,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit: number = 3;
}
