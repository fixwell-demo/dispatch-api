import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { ProviderRoutePlanner } from '../routing/provider-route-planner.js';
import { ROUTE_PLANNER } from './route-planner.js';
import { SimulatorService } from './simulator.service.js';

@Module({
  imports: [JobsModule],
  providers: [
    SimulatorService,
    { provide: ROUTE_PLANNER, useClass: ProviderRoutePlanner },
  ],
})
export class SimulatorModule {}
