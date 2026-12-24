import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNumber, Matches, Max, Min } from 'class-validator';
import { IsIsoDateTime } from '../../common/date-time.js';
import { IfSent } from '../../common/if-sent.js';
import { IsSingleLineText } from '../../common/text.js';
import { Trade } from '../../generated/prisma/enums.js';

/** Field rules shared by create and update. */
export const JOB_RULES = {
  reference: /^[A-Z]{2,4}-\d{3,6}$/,
  durationMinutes: { min: 15, max: 480 },
};

export class CreateJobDto {
  @ApiProperty({ pattern: JOB_RULES.reference.source, example: 'FW-2500' })
  @Matches(JOB_RULES.reference)
  reference!: string;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsSingleLineText(120)
  title!: string;

  @ApiProperty({ enum: Trade })
  @IsEnum(Trade)
  trade!: Trade;

  @ApiProperty({ minLength: 1, maxLength: 80 })
  @IsSingleLineText(80)
  customerName!: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsSingleLineText(200)
  address!: string;

  @ApiProperty({ minimum: -90, maximum: 90, example: 38.24 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: -122.64 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiPropertyOptional({ format: 'date-time' })
  @IfSent()
  @IsIsoDateTime()
  scheduledStart?: string;

  @ApiProperty({
    type: 'integer',
    minimum: JOB_RULES.durationMinutes.min,
    maximum: JOB_RULES.durationMinutes.max,
  })
  @IsInt()
  @Min(JOB_RULES.durationMinutes.min)
  @Max(JOB_RULES.durationMinutes.max)
  durationMinutes!: number;
}
