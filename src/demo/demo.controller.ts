import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { LimitDemoTokens } from '../throttling/demo-token-limit.js';
import { DemoEnabledGuard } from './demo-enabled.guard.js';
import { DemoTokenService } from './demo-token.service.js';
import { DemoTokenDto, DemoTokenResponseDto } from './dto/demo-token.dto.js';

@ApiTags('demo')
@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoTokenService) {}

  @Post('token')
  @Public()
  @UseGuards(DemoEnabledGuard)
  @LimitDemoTokens()
  @ApiOperation({
    description:
      'A 15 minute read-only token for a demo company. At most 10 a minute per client address. 404 when demo tokens are not enabled.',
  })
  @ApiCreatedResponse({ type: DemoTokenResponseDto })
  @ApiErrorResponses(400, 404, 429)
  async token(
    @Body() { company }: DemoTokenDto,
  ): Promise<DemoTokenResponseDto> {
    if (!this.demo.allows(company)) {
      throw new BadRequestException('company is not a demo company');
    }
    return { ...(await this.demo.issue(company)), company };
  }
}
