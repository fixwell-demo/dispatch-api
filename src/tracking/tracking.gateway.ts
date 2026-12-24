import { Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { errors } from 'jose';
import type { Subscription } from 'rxjs';
import type { Namespace, Socket } from 'socket.io';
import { SCOPES } from '../auth/scopes.js';
import {
  reasonFor,
  TokenRejected,
  TokenVerifier,
} from '../auth/token-verifier.js';
import type { DomainEvent } from '../events/domain-events.js';
import { EventBus } from '../events/event-bus.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RunLog } from '../runs/run-log.js';
import { closeConnection, isThrottled, markJoined } from './engine-guard.js';
import { TrackingSnapshot } from './tracking-snapshot.js';
import { TrafficLimits } from './traffic-limits.js';

interface SocketData {
  companyId: string;
  /** The company's slug. */
  company: string;
  expiresAt: Date;
}

type TrackingSocket = Socket<
  Record<string, never>,
  Record<string, (payload: unknown) => void>,
  Record<string, never>,
  SocketData
>;

const room = (companyId: string): string => `company:${companyId}`;

/** A socket still waiting for its snapshot, and what has happened meanwhile. */
interface Waiting {
  companyId: string;
  events: DomainEvent[];
}

/**
 * Live events of one company per socket. The company comes from the token of the
 * handshake and nothing a client sends is handled: there is deliberately no
 * `@SubscribeMessage`.
 */
@WebSocketGateway({ namespace: '/tracking' })
export class TrackingGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy
{
  private readonly logger = new Logger(TrackingGateway.name);
  private readonly waiting = new Map<string, Waiting>();
  @WebSocketServer()
  readonly namespace!: Namespace;
  private readonly expiries = new Map<string, NodeJS.Timeout>();
  private subscription: Subscription | undefined;

  constructor(
    private readonly limits: TrafficLimits,
    private readonly tokens: TokenVerifier,
    private readonly prisma: PrismaService,
    private readonly events: EventBus,
    private readonly snapshot: TrackingSnapshot,
    private readonly runs: RunLog,
  ) {}

  afterInit(namespace: Namespace): void {
    namespace.use((socket, next) => {
      void this.admit(socket as TrackingSocket, next);
    });
    // Socket.IO always serves `/`, which would let anyone stay connected.
    namespace.server.of('/').use((socket, next) => {
      this.refuse(socket, next, 'Unauthorized');
    });
    this.subscription = this.events.subscribe((event) =>
      this.forward(namespace, event),
    );
  }

  handleConnection(socket: TrackingSocket): void {
    const { companyId, expiresAt } = socket.data;
    markJoined(socket.conn);
    this.waiting.set(socket.id, { companyId, events: [] });
    const timer = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, expiresAt.getTime() - Date.now()),
    );
    this.expiries.set(socket.id, timer);
    socket.once('disconnect', () => {
      this.waiting.delete(socket.id);
      this.forget(socket.id);
    });
    void this.sendSnapshot(socket, companyId);
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
    for (const id of this.expiries.keys()) this.forget(id);
  }

  private forget(socketId: string): void {
    clearTimeout(this.expiries.get(socketId));
    this.expiries.delete(socketId);
  }

  private async admit(
    socket: TrackingSocket,
    next: (error?: Error) => void,
  ): Promise<void> {
    if (isThrottled(socket.conn)) {
      return this.refuse(socket, next, 'Too many requests');
    }
    // Gone already: nothing to look up for it.
    if (socket.conn.readyState !== 'open') {
      return this.refuse(socket, next, 'Unauthorized');
    }
    if (!this.take(socket)) {
      return this.refuse(socket, next, 'Too many connections');
    }
    try {
      socket.data = await this.authenticate(socket);
      next();
    } catch (error) {
      // One answer whatever the reason: the caller learns nothing from it.
      const expected =
        error instanceof TokenRejected || error instanceof errors.JOSEError;
      this.logger[expected ? 'debug' : 'error'](
        `Socket refused: ${reasonFor(error)}`,
      );
      this.refuse(socket, next, 'Unauthorized');
    }
  }

  // A refused client gets no connection to try again on.
  private refuse(
    socket: Pick<Socket, 'conn'>,
    next: (error: Error) => void,
    message: string,
  ): void {
    next(new Error(message));
    // After Socket.IO has queued its answer, which it does on the next tick.
    setImmediate(() => closeConnection(socket.conn));
  }

  /**
   * A slot for this socket. A client that leaves the namespace loses the
   * connection too, and the slot is free only once that is closed.
   */
  private take(socket: TrackingSocket): boolean {
    const release = this.limits.sockets.acquire(
      this.limits.address(socket.handshake.address, socket.handshake.headers),
    );
    if (!release) return false;
    socket.conn.once('close', release);
    socket.once('disconnect', () => closeConnection(socket.conn));
    // Or was lost already, before there was anything to hear it.
    if (socket.conn.readyState === 'closed') release();
    return true;
  }

  private async authenticate(socket: TrackingSocket): Promise<SocketData> {
    // `auth` only: a query string or a header ends up in proxy logs.
    const token: unknown = socket.handshake.auth?.['token'];
    if (typeof token !== 'string' || token === '') {
      throw new TokenRejected('no token');
    }
    const verified = await this.tokens.verify(token);
    if (!verified.scopes.includes(SCOPES.read)) {
      throw new TokenRejected('no read scope');
    }
    const company = await this.prisma.company.findUnique({
      where: { slug: verified.company },
      select: { id: true },
    });
    if (!company) throw new TokenRejected('unknown company');
    return {
      companyId: company.id,
      company: verified.company,
      expiresAt: verified.expiresAt,
    };
  }

  private async sendSnapshot(
    socket: TrackingSocket,
    companyId: string,
  ): Promise<void> {
    const started = performance.now();
    try {
      const snapshot = await this.snapshot.of(companyId);
      const held = this.waiting.get(socket.id);
      // Disconnected meanwhile.
      if (!held) return;
      this.waiting.delete(socket.id);
      socket.emit('tracking.snapshot', snapshot);
      // Nothing is awaited from here to the join, so none is missed or doubled.
      for (const event of held.events) this.send(socket, event);
      void socket.join(room(companyId));
      this.runs.observe(() => {
        if (!this.runs.covers(companyId)) return;
        this.runs.record('socketio-realtime', {
          input: `connect company=${socket.data.company}`,
          output: `snapshot: ${snapshot.technicians.length} technicians, ${snapshot.jobs.length} jobs`,
          durationMs: performance.now() - started,
          ok: true,
        });
      });
    } catch (error) {
      this.logger.error(`Snapshot failed: ${reasonFor(error)}`);
      // Without it the client shows nothing true: make it connect again.
      socket.disconnect(true);
    }
  }

  private forward(namespace: Namespace, event: DomainEvent): void {
    const started = performance.now();
    this.send(namespace.to(room(event.companyId)), event);
    this.recordForwarded(namespace, event, started);
    for (const { companyId, events } of this.waiting.values()) {
      if (companyId === event.companyId) events.push(event);
    }
  }

  /** Status changes only: positions would push everything else out. */
  private recordForwarded(
    namespace: Namespace,
    event: DomainEvent,
    started: number,
  ): void {
    this.runs.observe(() => {
      if (event.type !== 'job.status_changed') return;
      if (!this.runs.covers(event.companyId)) return;
      const sockets = namespace.adapter.rooms.get(room(event.companyId))?.size;
      this.runs.record('socketio-realtime', {
        input: `job.status_changed ${event.job.reference} ${event.job.status}`,
        output: `sent to ${sockets ?? 0} sockets`,
        durationMs: performance.now() - started,
        ok: true,
      });
    });
  }

  private send(
    to: { emit: (name: string, payload: unknown) => unknown },
    event: DomainEvent,
  ): void {
    const { type, companyId: _, ...payload } = event;
    // Also not for the clients: who asked for a change.
    if ('origin' in payload) {
      const { origin: __, ...rest } = payload;
      to.emit(type, rest);
    } else {
      to.emit(type, payload);
    }
  }
}
