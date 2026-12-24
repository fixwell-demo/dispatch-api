import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Subscription } from 'rxjs';
import type { Env } from '../config/env.js';
import { changedBy } from '../events/change-origin.js';
import { EventBus } from '../events/event-bus.js';
import { JobStatus, TechnicianStatus } from '../generated/prisma/enums.js';
import { JobsService } from '../jobs/jobs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RunLog } from '../runs/run-log.js';
import { seed } from '../seed/seed.js';
import { type LatLng, roundPosition } from './geo.js';
import { ROUTE_PLANNER, type RoutePlanner } from './route-planner.js';
import {
  type Action,
  createState,
  type OpenStatus,
  type SimJobInput,
  type SimState,
  type SimTechnicianInput,
  step,
  withRoute,
} from './simulation.js';

/** A process that was paused moves on by this much at most. */
const MAX_TICKS_PER_STEP = 5;
/** Not every write publishes an event: read again at least this often. */
const RELOAD_INTERVAL_MS = 10_000;
/** A round that has not ended by itself is cut off, so none can be held open. */
const ROUND_LIMIT_MS = 600_000;

const OPEN: OpenStatus[] = [
  JobStatus.UNASSIGNED,
  JobStatus.ASSIGNED,
  JobStatus.EN_ROUTE,
  JobStatus.IN_PROGRESS,
];
const TARGET = {
  start: JobStatus.EN_ROUTE,
  arrive: JobStatus.IN_PROGRESS,
  complete: JobStatus.COMPLETED,
} as const;

/**
 * Moves the technicians through their jobs, handing them unassigned ones when
 * they run out. Assignments and status changes go through `JobsService`, so every
 * job rule applies; other people change the same rows,
 * so whenever the database disagrees the state is read again.
 *
 * Meant for one instance of the API: two would drive the same technicians.
 */
@Injectable()
export class SimulatorService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SimulatorService.name);
  private timer: NodeJS.Timeout | undefined;
  private subscription: Subscription | undefined;
  private running: Promise<void> | undefined;
  private state: SimState | undefined;
  /** The database may no longer match `state`. */
  private stale = true;
  private stopped = false;
  private lastTick = 0;
  private loadedAt = 0;
  private roundStartedAt = 0;
  private readonly reported = new Set<string>();

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly events: EventBus,
    @Inject(ROUTE_PLANNER) private readonly planner: RoutePlanner,
    private readonly runs: RunLog,
  ) {}

  // Nothing is awaited here: the app also starts while the database is down.
  onApplicationBootstrap(): void {
    if (!this.config.get('SIMULATOR_ENABLED', { infer: true })) return;
    const tickMs = this.config.get('SIMULATOR_TICK_MS', { infer: true });
    const speed = this.config.get('SIMULATOR_SPEED', { infer: true });
    // A job assigned or cancelled, or a technician put off duty, by someone
    // else. The simulator's own changes come through here too; reading again
    // after those does no harm.
    this.subscription = this.events.subscribe((event) => {
      if (
        event.type === 'job.status_changed' ||
        event.type === 'technician.status_changed'
      ) {
        this.stale = true;
      }
    });
    this.lastTick = performance.now();
    this.roundStartedAt = this.lastTick;
    this.timer = setInterval(() => {
      // One at a time: the next one makes up for a skipped tick.
      if (this.running) return;
      const now = performance.now();
      const elapsed = Math.min(
        now - this.lastTick,
        MAX_TICKS_PER_STEP * tickMs,
      );
      this.lastTick = now;
      this.running = this.tick((elapsed / 1000) * speed)
        .catch((error: unknown) => this.report('tick', error))
        .finally(() => {
          this.running = undefined;
        });
    }, tickMs);
  }

  // Not onApplicationShutdown: by then Prisma has disconnected, and a tick still
  // running needs it. This module's hook runs before the global ones.
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    this.subscription?.unsubscribe();
    await this.running;
  }

  private async tick(dt: number): Promise<void> {
    const now = performance.now();
    if (now - this.roundStartedAt >= ROUND_LIMIT_MS) {
      this.logger.log('The round has run too long: starting over');
      return this.apply([{ type: 'reset' }]);
    }
    if (
      this.stale ||
      !this.state ||
      now - this.loadedAt >= RELOAD_INTERVAL_MS
    ) {
      await this.load();
    }
    await this.planRoutes();
    if (!this.state || this.stopped) return;
    const { state, actions } = step(this.state, dt);
    this.state = state;
    await this.apply(actions);
    await this.planRoutes();
  }

  private async load(): Promise<void> {
    // Cleared first: a change that arrives while reading counts again.
    this.stale = false;
    this.loadedAt = performance.now();
    try {
      const technicians: SimTechnicianInput[] = [];
      const jobs: SimJobInput[] = [];
      const companies = await this.prisma.company.findMany({
        select: { id: true },
      });
      for (const { id: companyId } of companies) {
        const rows = await this.prisma.technician.findMany({
          where: { companyId },
        });
        for (const row of rows) {
          technicians.push({
            id: row.id,
            companyId,
            status: row.status,
            trades: row.trades,
            position:
              row.lat === null || row.lng === null
                ? { lat: row.baseLat, lng: row.baseLng }
                : { lat: row.lat, lng: row.lng },
          });
        }
        const open = await this.prisma.job.findMany({
          where: { companyId, status: { in: OPEN } },
        });
        for (const row of open) {
          jobs.push({
            id: row.id,
            companyId,
            technicianId: row.technicianId,
            reference: row.reference,
            trade: row.trade,
            status: row.status as OpenStatus,
            destination: { lat: row.lat, lng: row.lng },
            durationMinutes: row.durationMinutes,
            scheduledStart: row.scheduledStart?.getTime() ?? null,
          });
        }
      }
      this.state = createState(technicians, jobs, this.state, Date.now());
    } catch (error) {
      this.stale = true;
      throw error;
    }
  }

  // Side by side: a slow planner holds the tick once, not once per technician.
  private async planRoutes(): Promise<void> {
    await Promise.all(
      (this.state?.technicians ?? []).map(
        async ({ id, position, activity }) => {
          if (activity.kind !== 'travelling' || activity.path) return;
          const path = await this.route(position, activity.destination);
          if (this.state) this.state = withRoute(this.state, id, path);
        },
      ),
    );
  }

  private async route(from: LatLng, to: LatLng): Promise<LatLng[]> {
    try {
      const path = await this.planner.route(from, to);
      if (path.length >= 2) return path;
    } catch (error) {
      this.report('route', error);
    }
    return [from, to];
  }

  private async apply(actions: Action[]): Promise<void> {
    /** Technicians whose position could not be written. */
    const lost = new Set<string>();
    for (const action of actions) {
      if (this.stopped) return;
      try {
        if (action.type === 'reset') {
          await this.reset();
        } else if (action.type === 'move') {
          if (!(await this.move(action))) lost.add(action.technicianId);
        } else if (action.type === 'assign') {
          const { companyId, jobId, technicianId } = action;
          await changedBy('simulator', () =>
            this.jobs.assign(companyId, jobId, technicianId, {
              onlyIfUnassigned: true,
            }),
          );
        } else if (!lost.has(action.technicianId)) {
          const { companyId, jobId, type } = action;
          await changedBy('simulator', () =>
            this.jobs.changeStatus(companyId, jobId, TARGET[type]),
          );
        }
      } catch (error) {
        this.stale = true;
        if (action.type === 'move') lost.add(action.technicianId);
        // Someone else changed the job first: expected, and read again.
        if (
          error instanceof ConflictException ||
          error instanceof NotFoundException
        ) {
          this.logger.debug(`${action.type} refused: ${error.message}`);
        } else {
          this.report(action.type, error);
        }
      }
    }
  }

  /** False when the technician is not driving any more; nothing is sent then. */
  private async move({
    companyId,
    technicianId,
    position,
  }: Extract<Action, { type: 'move' }>): Promise<boolean> {
    const rounded = roundPosition(position);
    const at = new Date();
    const status = TechnicianStatus.EN_ROUTE;
    const { count } = await this.prisma.technician.updateMany({
      where: { id: technicianId, companyId, status },
      data: { ...rounded, positionAt: at },
    });
    if (count === 0) {
      this.stale = true;
      return false;
    }
    this.events.publish({
      type: 'technician.position',
      companyId,
      technician: { id: technicianId, status, ...rounded },
      at: at.toISOString(),
    });
    return true;
  }

  private async reset(): Promise<void> {
    // Dropped before the reseed: the fixtures reuse the ids, so no progress may
    // be carried over. If the reseed fails, the wait starts again.
    this.state = undefined;
    this.stale = true;
    this.roundStartedAt = performance.now();
    const { companies: owners, technicians, jobs } = await seed(this.prisma);
    this.runs.record('prisma-postgres', {
      input: 'seed',
      output: `${owners} companies, ${technicians} technicians, ${jobs} jobs`,
      durationMs: performance.now() - this.roundStartedAt,
      ok: true,
    });
    const at = new Date().toISOString();
    const companies = await this.prisma.company.findMany({
      select: { id: true },
    });
    for (const { id: companyId } of companies) {
      this.events.publish({ type: 'tracking.reset', companyId, at });
    }
    await this.load();
  }

  /** Once per kind of failure, not once per tick. */
  private report(where: string, error: unknown): void {
    const { name, code, message, stack } = (
      error instanceof Error ? error : new Error(String(error))
    ) as Error & { code?: unknown };
    const kind = `${where}:${name}:${typeof code === 'string' ? code : ''}`;
    if (this.reported.has(kind)) return;
    this.reported.add(kind);
    this.logger.error(
      `Simulator ${where} failed (${name}): ${message}. Further ones like it are not logged.`,
      stack,
    );
  }
}
