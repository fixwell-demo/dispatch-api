import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Subscription } from 'rxjs';
import type { Env } from '../config/env.js';
import type { DomainEvent } from '../events/domain-events.js';
import { EventBus } from '../events/event-bus.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EVENT_HEADERS, sign } from './signature.js';

export interface OutboundOptions {
  /** Waits between the attempts: one more attempt than there are waits. */
  retryWaitsMs: readonly number[];
  /** For one attempt, from when it is sent to the answer's headers. */
  timeoutMs: number;
  fetch: typeof fetch;
}

export const OUTBOUND_OPTIONS = Symbol('OUTBOUND_OPTIONS');
export const OUTBOUND_DEFAULTS: OutboundOptions = {
  retryWaitsMs: [1000, 5000, 25_000],
  timeoutMs: 3000,
  fetch,
};

/** Events waiting, the one being sent not counted. */
const MAX_QUEUED = 200;
const WARNING_EVERY_MS = 60_000;
const USER_AGENT = 'fixwell-dispatch-api';
const EVENT = 'job.status_changed';

type StatusChange = Extract<DomainEvent, { type: 'job.status_changed' }>;

/** A refusal that sending again does not change. */
const isFinal = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

interface Target {
  url: string;
  secret: string;
}

/**
 * Tells the operations app of job status changes, one at a time and in order.
 * Nothing waits for it: the queue is in memory and bounded, and what cannot be
 * delivered is logged and dropped.
 */
@Injectable()
export class OutboundDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboundDispatcher.name);
  private readonly queue: StatusChange[] = [];
  private readonly stopped = new AbortController();
  private subscription: Subscription | undefined;
  private worker: Promise<void> | undefined;
  private warnedAt = -Infinity;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly events: EventBus,
    private readonly prisma: PrismaService,
    @Inject(OUTBOUND_OPTIONS) private readonly options: OutboundOptions,
  ) {}

  get queued(): number {
    return this.queue.length;
  }

  onModuleInit(): void {
    const url = this.config.get('OPS_APP_WEBHOOK_URL', { infer: true });
    const secret = this.config.get('OUTBOUND_HMAC_SECRET', { infer: true });
    if (!url || !secret) return;
    this.subscription = this.events.subscribe((event) => {
      // The simulator's changes are too many to report, and what an inbound
      // event did is already known to whoever sent it.
      if (event.type !== EVENT || event.origin !== 'api') return;
      this.enqueue({ url, secret }, event);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.subscription?.unsubscribe();
    this.stopped.abort();
    if (this.queue.length > 0) {
      this.logger.warn(`${this.queue.length} events not sent: shutting down`);
      this.queue.length = 0;
    }
    await this.worker;
  }

  private enqueue(target: Target, event: StatusChange): void {
    if (this.queue.length >= MAX_QUEUED) {
      this.queue.shift();
      if (Date.now() - this.warnedAt >= WARNING_EVERY_MS) {
        this.warnedAt = Date.now();
        this.logger.warn('The queue is full: dropping the oldest events');
      }
    }
    this.queue.push(event);
    this.worker ??= this.drain(target);
  }

  private async drain(target: Target): Promise<void> {
    for (
      let event = this.queue.shift();
      event && !this.stopped.signal.aborted;
      event = this.queue.shift()
    ) {
      await this.deliver(target, event);
    }
    this.worker = undefined;
  }

  private async deliver(target: Target, event: StatusChange): Promise<void> {
    // Built once: every attempt carries the same event id and bytes.
    let body: string | undefined;
    for (let attempt = 0; !this.stopped.signal.aborted; attempt++) {
      let failure: string;
      try {
        body ??= await this.compose(event);
        // The company is gone, so there is nothing to say.
        if (body === undefined) return;
        const status = await this.post(target, body);
        if (status >= 200 && status < 300) return;
        failure = `HTTP ${status}`;
        if (isFinal(status)) {
          this.logger.debug(
            `${EVENT} of ${event.job.reference} refused: ${failure}`,
          );
          return;
        }
      } catch {
        // No detail: an error of `fetch` can name the address.
        failure = 'no answer';
      }
      if (this.stopped.signal.aborted) return;
      const wait = this.options.retryWaitsMs[attempt];
      if (wait === undefined) {
        this.logger.warn(
          `${EVENT} of ${event.job.reference} not delivered after ${attempt + 1} attempts: ${failure}`,
        );
        return;
      }
      // Rejects at shutdown, which the loop's condition then sees.
      await sleep(wait, undefined, { signal: this.stopped.signal }).catch(
        () => undefined,
      );
    }
  }

  /** Looked up here, so that the request that changed the job never waits. */
  private async compose({
    companyId,
    job,
    at,
  }: StatusChange): Promise<string | undefined> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { slug: true },
    });
    if (!company) return undefined;
    const technician = job.technicianId
      ? await this.prisma.technician.findFirst({
          where: { id: job.technicianId, companyId },
          select: { email: true },
        })
      : null;
    return JSON.stringify({
      id: randomUUID(),
      type: EVENT,
      version: 1,
      occurred_at: at,
      source: 'dispatch-api',
      data: {
        company: company.slug,
        job: {
          reference: job.reference,
          status: job.status,
          technicianEmail: technician?.email ?? null,
        },
      },
    });
  }

  /** The status of one attempt, which has its own delivery id and timestamp. */
  private async post({ url, secret }: Target, body: string): Promise<number> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await this.options.fetch(url, {
      method: 'POST',
      // The configured address only.
      redirect: 'error',
      signal: AbortSignal.any([
        this.stopped.signal,
        AbortSignal.timeout(this.options.timeoutMs),
      ]),
      headers: {
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
        [EVENT_HEADERS.event]: EVENT,
        [EVENT_HEADERS.delivery]: randomUUID(),
        [EVENT_HEADERS.timestamp]: timestamp,
        [EVENT_HEADERS.signature]: sign(secret, timestamp, Buffer.from(body)),
      },
      body,
    });
    // The answer is of no interest; not waited for.
    response.body?.cancel().catch(() => undefined);
    return response.status;
  }
}
