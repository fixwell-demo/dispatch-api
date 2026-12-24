import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { TechniciansModule } from '../technicians/technicians.module.js';
import { TrackingSnapshot } from './tracking-snapshot.js';
import { TrackingGateway } from './tracking.gateway.js';
import { TrafficLimits } from './traffic-limits.js';

@Module({
  imports: [AuthModule, JobsModule, TechniciansModule],
  providers: [TrackingGateway, TrackingSnapshot, TrafficLimits],
})
export class TrackingModule {}
