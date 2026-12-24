import { Global, Module } from '@nestjs/common';
import { MigrationsRunRecorder } from './migrations-run.recorder.js';
import { RunLog } from './run-log.js';
import { RunsController } from './runs.controller.js';

@Global()
@Module({
  controllers: [RunsController],
  providers: [RunLog, MigrationsRunRecorder],
  exports: [RunLog],
})
export class RunsModule {}
