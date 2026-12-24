import { ApiProperty } from '@nestjs/swagger';
import type { Technician } from '../../generated/prisma/client.js';
import { TechnicianStatus, Trade } from '../../generated/prisma/enums.js';

export class CoordinatesDto {
  @ApiProperty()
  lat!: number;

  @ApiProperty()
  lng!: number;
}

export class PositionDto extends CoordinatesDto {
  @ApiProperty({ format: 'date-time' })
  at!: string;
}

export class TechnicianDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ format: 'email' })
  email!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ enum: Trade, isArray: true })
  trades!: Trade[];

  @ApiProperty({ enum: TechnicianStatus })
  status!: TechnicianStatus;

  @ApiProperty({
    type: PositionDto,
    nullable: true,
    description: 'Last known position',
  })
  position!: PositionDto | null;

  @ApiProperty({ type: CoordinatesDto })
  base!: CoordinatesDto;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** Field by field, so that a new column (or `companyId`) is never exposed. */
export function toTechnicianDto(row: Technician): TechnicianDto {
  const { lat, lng, positionAt } = row;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    trades: row.trades,
    status: row.status,
    position:
      lat === null || lng === null || positionAt === null
        ? null
        : { lat, lng, at: positionAt.toISOString() },
    base: { lat: row.baseLat, lng: row.baseLng },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
