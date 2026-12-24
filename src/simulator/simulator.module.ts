import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { ROUTE_PLANNER, StraightLineRoutePlanner } from './route-planner.js';
import { SimulatorService } from './simulator.service.js';

@Module({
  imports: [JobsModule],
  providers: [
    SimulatorService,
    { provide: ROUTE_PLANNER, useClass: StraightLineRoutePlanner },
  ],
})
export class SimulatorModule {}
