import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsNumber,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsEmailText, IsSingleLineText } from '../../common/text.js';
import { Trade } from '../../generated/prisma/enums.js';

/** Field rules shared by create and update. */
export const TECHNICIAN_PATTERNS = {
  // Fictional numbers only.
  phone: /^555-01\d\d$/,
};

export class CreateTechnicianDto {
  @ApiProperty({ minLength: 1, maxLength: 80 })
  @IsSingleLineText(80)
  name!: string;

  @ApiProperty({ format: 'email', maxLength: 120 })
  @IsEmailText()
  @MaxLength(120)
  email!: string;

  @ApiProperty({
    pattern: TECHNICIAN_PATTERNS.phone.source,
    example: '555-0150',
  })
  @Matches(TECHNICIAN_PATTERNS.phone)
  phone!: string;

  @ApiProperty({
    enum: Trade,
    isArray: true,
    minItems: 1,
    maxItems: 4,
    uniqueItems: true,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsEnum(Trade, { each: true })
  trades!: Trade[];

  @ApiProperty({ minimum: -90, maximum: 90, example: 38.24 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  baseLat!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: -122.64 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  baseLng!: number;
}
