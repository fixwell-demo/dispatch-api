import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiCompanyAuth } from '../auth/api-company-auth.js';
import { CompanyId } from '../auth/company-id.decorator.js';
import { RequireScopes } from '../auth/require-scopes.decorator.js';
import { SCOPES } from '../auth/scopes.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { HttpRunInterceptor } from '../runs/http-run.interceptor.js';
import { AtLeastOneFieldPipe } from '../common/at-least-one-field.pipe.js';
import { ApiPaginatedResponse, type Paginated } from '../common/paginated.js';
import { AssignJobDto } from './dto/assign-job.dto.js';
import { ChangeJobStatusDto } from './dto/change-job-status.dto.js';
import { CreateJobDto } from './dto/create-job.dto.js';
import { JobDto, StatusConflictDto } from './dto/job.dto.js';
import { ListJobsQuery } from './dto/list-jobs.query.js';
import { UpdateJobDto } from './dto/update-job.dto.js';
import { JobsService } from './jobs.service.js';

@ApiTags('jobs')
@ApiCompanyAuth()
@RequireScopes(SCOPES.read)
@UseInterceptors(HttpRunInterceptor)
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  @ApiPaginatedResponse(JobDto)
  @ApiErrorResponses(400)
  list(
    @CompanyId() companyId: string,
    @Query() query: ListJobsQuery,
  ): Promise<Paginated<JobDto>> {
    return this.jobs.list(companyId, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: JobDto })
  @ApiErrorResponses(400, 404)
  get(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JobDto> {
    return this.jobs.get(companyId, id);
  }

  @Post()
  @RequireScopes(SCOPES.read, SCOPES.write)
  @ApiCreatedResponse({ type: JobDto })
  @ApiErrorResponses(400, 409)
  create(
    @CompanyId() companyId: string,
    @Body() dto: CreateJobDto,
  ): Promise<JobDto> {
    return this.jobs.create(companyId, dto);
  }

  @Patch(':id')
  @RequireScopes(SCOPES.read, SCOPES.write)
  @ApiOkResponse({ type: JobDto })
  @ApiErrorResponses(400, 404, 409)
  update(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(AtLeastOneFieldPipe) dto: UpdateJobDto,
  ): Promise<JobDto> {
    return this.jobs.update(companyId, id, dto);
  }

  @Post(':id/assign')
  @RequireScopes(SCOPES.read, SCOPES.write)
  @HttpCode(200)
  @ApiOperation({
    description:
      'A dispatcher override: it does not check the technician’s schedule, which `POST /jobs/{id}/schedule` does.',
  })
  @ApiOkResponse({ type: JobDto })
  @ApiErrorResponses(400, 404, 409)
  assign(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { technicianId }: AssignJobDto,
  ): Promise<JobDto> {
    return this.jobs.assign(companyId, id, technicianId);
  }

  @Post(':id/status')
  @RequireScopes(SCOPES.read, SCOPES.write)
  @HttpCode(200)
  @ApiOperation({
    description:
      'Setting off (EN_ROUTE) needs an AVAILABLE technician who has the trade of the job, and the technician follows the job, except that cancelling a job not yet started leaves them as they are.',
  })
  @ApiOkResponse({ type: JobDto })
  @ApiErrorResponses(400, 404)
  @ApiResponse({
    status: 409,
    description:
      'The job cannot go to this status from its current one (the body lists the `allowed` ones), or it is to set off and its technician is not available or lacks the trade',
    type: StatusConflictDto,
  })
  changeStatus(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { status }: ChangeJobStatusDto,
  ): Promise<JobDto> {
    return this.jobs.changeStatus(companyId, id, status);
  }
}
