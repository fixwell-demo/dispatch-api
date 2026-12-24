import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignJobDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  technicianId!: string;
}
