import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { ListRunsQuery } from './dto/list-runs.query.js';
import { RunsDto } from './dto/runs.dto.js';
import { RunLog } from './run-log.js';

@ApiTags('demo')
@Controller('demo/runs')
export class RunsController {
  constructor(private readonly runs: RunLog) {}

  @Get()
  @Public()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    description:
      'The last 50 runs of one demonstrated feature, personal-looking fields masked. Kept in memory: it starts empty after a restart.',
  })
  @ApiOkResponse({ type: RunsDto })
  @ApiErrorResponses(400, 429)
  list(@Query() { skill }: ListRunsQuery): RunsDto {
    return { skill, runs: this.runs.list(skill) };
  }
}
