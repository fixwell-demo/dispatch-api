import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { RunLog } from './run-log.js';

/** Records, once per start, which migrations the database has. */
@Injectable()
export class MigrationsRunRecorder
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(MigrationsRunRecorder.name);
  private reading: Promise<void> | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunLog,
  ) {}

  // Nothing is awaited here: the app also starts while the database is down.
  onApplicationBootstrap(): void {
    this.reading = this.read();
  }

  async onModuleDestroy(): Promise<void> {
    await this.reading;
  }

  private async read(): Promise<void> {
    const started = performance.now();
    let output = 'could not be read';
    let ok = false;
    try {
      // Prisma has no model for its own table. No value goes into the query.
      const applied = await this.prisma.$queryRaw<{ migration_name: string }[]>`
        SELECT migration_name FROM _prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY migration_name`;
      output = `${applied.length} applied, last ${applied.at(-1)?.migration_name ?? 'none'}`;
      ok = true;
    } catch (error) {
      this.logger.warn(
        `The applied migrations could not be read: ${String(error)}`,
      );
    }
    this.runs.record('prisma-postgres', {
      input: 'migrations',
      output,
      durationMs: performance.now() - started,
      ok,
    });
  }
}
