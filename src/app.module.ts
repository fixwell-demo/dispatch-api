import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';
import { validateEnv } from './config/env.js';
import { DemoModule } from './demo/demo.module.js';
import { EventsApiModule } from './events-api/events-api.module.js';
import { EventsModule } from './events/events.module.js';
import { HealthModule } from './health/health.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RoutingModule } from './routing/routing.module.js';
import { RunsModule } from './runs/runs.module.js';
import { SchedulingModule } from './scheduling/scheduling.module.js';
import { SimulatorModule } from './simulator/simulator.module.js';
import { TechniciansModule } from './technicians/technicians.module.js';
import { ThrottlingModule } from './throttling/throttling.module.js';
import { TrackingModule } from './tracking/tracking.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    EventsModule,
    RoutingModule,
    RunsModule,
    // Before AuthModule: its guard has to run first.
    ThrottlingModule,
    AuthModule,
    HealthModule,
    TechniciansModule,
    JobsModule,
    SchedulingModule,
    DemoModule,
    TrackingModule,
    SimulatorModule,
    EventsApiModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: PrismaExceptionFilter }],
})
export class AppModule {}
