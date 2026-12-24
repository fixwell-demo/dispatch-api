import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, ValidateIf } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.dto.js';
import { TechnicianStatus, Trade } from '../../generated/prisma/enums.js';

export class ListTechniciansQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: TechnicianStatus })
  @ValidateIf((_query, value) => value !== undefined)
  @IsEnum(TechnicianStatus)
  status?: TechnicianStatus;

  @ApiPropertyOptional({ enum: Trade })
  @ValidateIf((_query, value) => value !== undefined)
  @IsEnum(Trade)
  trade?: Trade;
}
