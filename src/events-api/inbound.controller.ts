import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator.js';
import { ErrorDto } from '../common/error.dto.js';
import { LimitEvents } from '../throttling/events-limit.js';
import {
  EventAppliedDto,
  JobAssignedEventDto,
} from './dto/job-assigned.dto.js';
import { InboundSignatureGuard } from './inbound-signature.guard.js';
import { InboundService } from './inbound.service.js';

const REFUSALS = {
  400: 'Invalid event, or X-Fixwell-Event is not its type',
  401: 'The signature or the timestamp does not hold',
  404: 'Inbound events are not enabled',
  409: 'The job cannot be assigned',
  422: 'Unknown company or technician',
  429: 'Rate limit exceeded; Retry-After says for how many seconds',
  503: 'This event id is being processed; Retry-After says when to ask again',
};

/** Long enough for an assignment to have ended. */
const BUSY_RETRY_SECONDS = 5;

/** Public to the token guard: the signature is its authentication. */
@ApiTags('events')
@Controller('events')
export class InboundController {
  constructor(private readonly inbound: InboundService) {}

  @Post('job-assigned')
  @Public()
  @UseGuards(InboundSignatureGuard)
  @LimitEvents()
  @HttpCode(200)
  @ApiOperation({
    description:
      'A `job.assigned` event from the operations app (`contracts/job.assigned.json`): creates or re-plans the job and assigns it. Signed, not authorised by a token. The body is at most 64 kB, uncompressed; anything wrong before the signature holds answers 401. At most 60 a minute per client address.',
  })
  @ApiHeader({ name: 'X-Fixwell-Event', required: true })
  @ApiHeader({
    name: 'X-Fixwell-Delivery',
    description: 'A UUID of the delivery; not covered by the signature',
  })
  @ApiHeader({
    name: 'X-Fixwell-Timestamp',
    required: true,
    description: 'Unix seconds, at most 300 from the server’s clock',
  })
  @ApiHeader({
    name: 'X-Fixwell-Signature',
    required: true,
    description: 'sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">',
  })
  @ApiOkResponse({ type: EventAppliedDto })
  @ApiResponse({ status: 400, description: REFUSALS[400], type: ErrorDto })
  @ApiResponse({ status: 401, description: REFUSALS[401], type: ErrorDto })
  @ApiResponse({ status: 404, description: REFUSALS[404], type: ErrorDto })
  @ApiResponse({ status: 409, description: REFUSALS[409], type: ErrorDto })
  @ApiResponse({ status: 422, description: REFUSALS[422], type: ErrorDto })
  @ApiResponse({ status: 429, description: REFUSALS[429], type: ErrorDto })
  @ApiResponse({ status: 503, description: REFUSALS[503], type: ErrorDto })
  async receive(
    @Headers('x-fixwell-event') name: string | undefined,
    @Body() event: JobAssignedEventDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<EventAppliedDto> {
    if (name !== event.type) {
      throw new BadRequestException('X-Fixwell-Event must be the event’s type');
    }
    const answer = await this.inbound.apply(event);
    if (answer === 'busy') {
      response.setHeader('Retry-After', BUSY_RETRY_SECONDS);
      throw new ServiceUnavailableException('This event is being processed');
    }
    return answer;
  }
}
