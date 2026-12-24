import { ApiProperty } from '@nestjs/swagger';
import { type Run, type Skill, SKILLS } from '../run-log.js';

export class RunDto implements Run {
  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ maxLength: 500, description: 'What came in, masked' })
  input!: string;

  @ApiProperty({ maxLength: 500, description: 'What went out, masked' })
  output!: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  duration_ms!: number;

  @ApiProperty({ enum: ['ok', 'error'] })
  result!: 'ok' | 'error';
}

export class RunsDto {
  @ApiProperty({ enum: SKILLS })
  skill!: Skill;

  @ApiProperty({
    type: [RunDto],
    maxItems: 50,
    description: 'Most recent first',
  })
  runs!: RunDto[];
}
