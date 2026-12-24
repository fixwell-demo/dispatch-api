import {
  BadRequestException,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Subscription } from 'rxjs';
import { changedBy } from '../events/change-origin.js';
import { EventBus } from '../events/event-bus.js';
import { JobsService } from '../jobs/jobs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TechniciansService } from '../technicians/technicians.service.js';
import type {
  EventAppliedDto,
  JobAssignedEventDto,
} from './dto/job-assigned.dto.js';
import { EventOrdering } from './ordering.js';
import { ReplayCache } from './replay-cache.js';
import { MAX_SKEW_SECONDS } from './signature.js';

const unknownParty = () =>
  new UnprocessableEntityException('Unknown company or technician');

/** What an event id has come to: still running, or answered for this job. */
type Delivery = { jobId: string } | 'running';

@Injectable()
export class InboundService implements OnModuleInit, OnModuleDestroy {
  private readonly deliveries = new ReplayCache<Delivery>();
  private readonly ordering = new EventOrdering();
  private subscription: Subscription | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly technicians: TechniciansService,
    private readonly events: EventBus,
  ) {}

  onModuleInit(): void {
    // The jobs the times were about are gone.
    this.subscription = this.events.subscribe((event) => {
      if (event.type === 'tracking.reset') {
        this.ordering.forget(event.companyId);
      }
    });
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
  }

  /** `busy` while another delivery of the same id is being applied. */
  async apply(event: JobAssignedEventDto): Promise<EventAppliedDto | 'busy'> {
    // It would supersede every event sent until that time.
    if (Date.parse(event.occurred_at) - Date.now() > MAX_SKEW_SECONDS * 1000) {
      throw new BadRequestException('occurred_at is in the future');
    }
    const key = event.id.toLowerCase();
    // Before the first await, so that of two deliveries at once only one runs.
    const known = this.deliveries.claim(key, 'running');
    if (known === 'running') return 'busy';
    if (known) return { status: 'duplicate', jobId: known.jobId };
    try {
      const answer = await this.assign(event);
      this.deliveries.settle(key, { jobId: answer.jobId });
      return answer;
    } catch (error) {
      // Refused or failed, sending it again is a fresh try.
      this.deliveries.forget(key);
      throw error;
    }
  }

  /**
   * Creates or re-plans the job and assigns it, in the named company only,
   * unless a newer event about the job has already been applied.
   */
  private async assign({
    occurred_at,
    data: { company: slug, job, technician },
  }: JobAssignedEventDto): Promise<EventAppliedDto> {
    const company = await this.prisma.company.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!company) throw unknownParty();
    const key = `${company.id} ${job.reference}`;
    const at = Date.parse(occurred_at);
    return this.ordering.inTurn(key, async () => {
      const last = this.ordering.last(key);
      // A reseed by another process is not announced here, so look.
      if (last && at < last.at && (await this.has(company.id, job.reference))) {
        return { status: 'superseded', jobId: last.jobId };
      }
      const found = await this.technicians.findByEmail(
        company.id,
        technician.email,
      );
      if (!found) throw unknownParty();
      const { id } = await changedBy('event', () =>
        this.jobs.applyAssignment(company.id, job, found.id),
      );
      this.ordering.record(key, at, id);
      return { status: 'applied', jobId: id };
    });
  }

  private async has(companyId: string, reference: string): Promise<boolean> {
    return (
      (await this.prisma.job.count({ where: { companyId, reference } })) > 0
    );
  }
}
