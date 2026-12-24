import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { IfSent } from '../../common/if-sent.js';
import { IsSingleLineText } from '../../common/text.js';
import { TechnicianStatus, Trade } from '../../generated/prisma/enums.js';
import { TECHNICIAN_PATTERNS } from './create-technician.dto.js';

/** EN_ROUTE and ON_JOB follow from a job's status; nothing else sets them. */
export const MANUAL_STATUSES: TechnicianStatus[] = [
  TechnicianStatus.AVAILABLE,
  TechnicianStatus.OFF_DUTY,
];

// "At least one field" is checked by AtLeastOneFieldPipe on the route.
export class UpdateTechnicianDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 80 })
  @IfSent()
  @IsSingleLineText(80)
  name?: string;

  @ApiPropertyOptional({ pattern: TECHNICIAN_PATTERNS.phone.source })
  @IfSent()
  @Matches(TECHNICIAN_PATTERNS.phone)
  phone?: string;

  @ApiPropertyOptional({
    enum: Trade,
    isArray: true,
    minItems: 1,
    maxItems: 4,
    uniqueItems: true,
  })
  @IfSent()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsEnum(Trade, { each: true })
  trades?: Trade[];

  @ApiPropertyOptional({
    enum: MANUAL_STATUSES,
    description: 'Cannot be changed while the technician is on a job',
  })
  @IfSent()
  @IsIn(MANUAL_STATUSES)
  status?: TechnicianStatus;

  @ApiPropertyOptional({ minimum: -90, maximum: 90 })
  @IfSent()
  @IsNumber()
  @Min(-90)
  @Max(90)
  baseLat?: number;

  @ApiPropertyOptional({ minimum: -180, maximum: 180 })
  @IfSent()
  @IsNumber()
  @Min(-180)
  @Max(180)
  baseLng?: number;
}
