import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, Max, Min, ValidateIf } from 'class-validator';
import { IsIsoDateTime } from '../../common/date-time.js';
import { IfSent } from '../../common/if-sent.js';
import { IsSingleLineText } from '../../common/text.js';
import { JOB_RULES } from './create-job.dto.js';

// "At least one field" is checked by AtLeastOneFieldPipe on the route.
export class UpdateJobDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 120 })
  @IfSent()
  @IsSingleLineText(120)
  title?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IfSent()
  @IsSingleLineText(200)
  address?: string;

  @ApiPropertyOptional({ minimum: -90, maximum: 90 })
  @IfSent()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({ minimum: -180, maximum: 180 })
  @IfSent()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null unschedules the job',
  })
  @ValidateIf((_dto, value) => value !== undefined && value !== null)
  @IsIsoDateTime()
  scheduledStart?: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: JOB_RULES.durationMinutes.min,
    maximum: JOB_RULES.durationMinutes.max,
  })
  @IfSent()
  @IsInt()
  @Min(JOB_RULES.durationMinutes.min)
  @Max(JOB_RULES.durationMinutes.max)
  durationMinutes?: number;
}
