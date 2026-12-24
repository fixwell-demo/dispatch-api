import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiCompanyAuth } from '../auth/api-company-auth.js';
import { CompanyId } from '../auth/company-id.decorator.js';
import { RequireScopes } from '../auth/require-scopes.decorator.js';
import { SCOPES } from '../auth/scopes.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { HttpRunInterceptor } from '../runs/http-run.interceptor.js';
import { JobDto } from '../jobs/dto/job.dto.js';
import { LimitSlots, SLOTS_PER_MINUTE } from '../throttling/slots-limit.js';
import { BookSlotDto } from './dto/book-slot.dto.js';
import { ListSlotsQuery } from './dto/list-slots.query.js';
import { SlotListDto } from './dto/slot.dto.js';
import { SchedulingService } from './scheduling.service.js';

@ApiTags('scheduling')
@ApiCompanyAuth()
@RequireScopes(SCOPES.read)
@UseInterceptors(HttpRunInterceptor)
@Controller('jobs/:id')
export class SchedulingController {
  constructor(private readonly scheduling: SchedulingService) {}

  @Get('slots')
  @LimitSlots()
  @ApiOperation({
    description: `The earliest slot of each qualified technician on duty, counting drive time from where they will be and on to their next job. Work not done yet (started, overdue, or assigned without a planned start) comes first, from now, in that order. Working day 08:00 to 18:00 UTC, 7 days from \`after\`. Planned from 5 minutes ahead, so that there is time to book. At most ${SLOTS_PER_MINUTE} requests a minute per client address.`,
  })
  @ApiOkResponse({ type: SlotListDto })
  @ApiErrorResponses(400, 404, 409)
  slots(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListSlotsQuery,
  ): Promise<SlotListDto> {
    return this.scheduling.slotsFor(companyId, id, query);
  }

  @Post('schedule')
  @RequireScopes(SCOPES.read, SCOPES.write)
  @HttpCode(200)
  @ApiOperation({
    description:
      'Assigns and schedules the job, or moves an assigned one, if the slot still fits by the rule of the proposals.',
  })
  @ApiOkResponse({ type: JobDto })
  @ApiErrorResponses(400, 404, 409)
  book(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BookSlotDto,
  ): Promise<JobDto> {
    return this.scheduling.book(companyId, id, dto);
  }
}
