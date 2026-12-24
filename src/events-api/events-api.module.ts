import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { TechniciansModule } from '../technicians/technicians.module.js';
import { InboundController } from './inbound.controller.js';
import { InboundService } from './inbound.service.js';
import {
  OUTBOUND_DEFAULTS,
  OUTBOUND_OPTIONS,
  OutboundDispatcher,
} from './outbound.dispatcher.js';

/** Signed events with the operations app, each direction off unless set up. */
@Module({
  imports: [JobsModule, TechniciansModule],
  controllers: [InboundController],
  providers: [
    InboundService,
    OutboundDispatcher,
    { provide: OUTBOUND_OPTIONS, useValue: OUTBOUND_DEFAULTS },
  ],
})
export class EventsApiModule {}
