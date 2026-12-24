import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type Observable, Subject, type Subscription } from 'rxjs';
import type { DomainEvent } from './domain-events.js';

/** In-process domain events. Publish only what is already committed. */
@Injectable()
export class EventBus implements OnApplicationShutdown {
  private readonly logger = new Logger(EventBus.name);
  private readonly subject = new Subject<DomainEvent>();

  /**
   * For composing with operators. An error a subscriber of this leaves unhandled
   * ends the process, as with any RxJS stream: prefer `subscribe`.
   */
  readonly events$: Observable<DomainEvent> = this.subject.asObservable();

  publish(event: DomainEvent): void {
    this.subject.next(event);
  }

  /** A handler that throws or rejects is logged and keeps receiving. */
  subscribe(
    handler: (event: DomainEvent) => void | Promise<void>,
  ): Subscription {
    return this.events$.subscribe((event) => {
      const failed = (error: unknown) => {
        this.logger.error(`A handler of ${event.type} failed`, error);
      };
      try {
        void Promise.resolve(handler(event)).catch(failed);
      } catch (error) {
        failed(error);
      }
    });
  }

  onApplicationShutdown(): void {
    this.subject.complete();
  }
}
