import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '../auth/public.decorator.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ExemptOnLoopback } from '../throttling/loopback.js';

@Public()
@ApiErrorResponses(429)
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  // Anonymous callers can hit this route at will, so only changes are logged.
  private database: 'unknown' | 'up' | 'down' = 'unknown';

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ExemptOnLoopback()
  async check(): Promise<{ status: 'ok'; db: 'up' }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (error: unknown) {
      // The cause goes to the log only; the response must not describe it.
      if (this.database !== 'down') {
        this.database = 'down';
        this.logger.error(
          'Database health check failed',
          error instanceof Error ? error.stack : String(error),
        );
      }
      throw new ServiceUnavailableException({ status: 'error', db: 'down' });
    }
    if (this.database === 'down') {
      this.logger.log('Database health check recovered');
    }
    this.database = 'up';
    return { status: 'ok', db: 'up' };
  }
}
