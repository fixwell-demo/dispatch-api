import { Injectable } from '@nestjs/common';

/** What time it is for scheduling; tests pin it. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
