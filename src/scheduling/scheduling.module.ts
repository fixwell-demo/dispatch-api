import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { Clock } from './clock.js';
import { SchedulingController } from './scheduling.controller.js';
import { SchedulingService } from './scheduling.service.js';

@Module({
  imports: [JobsModule],
  controllers: [SchedulingController],
  providers: [SchedulingService, Clock],
})
export class SchedulingModule {}
