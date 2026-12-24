import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { type Skill, SKILLS } from '../run-log.js';

export class ListRunsQuery {
  @ApiProperty({ enum: SKILLS })
  @IsIn(SKILLS)
  skill!: Skill;
}
