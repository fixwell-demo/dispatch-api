import { IoAdapter } from '@nestjs/platform-socket.io';
import type {
  IncomingMessage,
  Server as HttpServer,
  ServerResponse,
} from 'node:http';
import type { Duplex } from 'node:stream';
import type { Server, ServerOptions } from 'socket.io';
import { closeWithGrace } from './close-with-grace.js';
import { guardEngine, JOIN_TIMEOUT_MS } from './engine-guard.js';
import { isAllowedOrigin } from './socket-auth.js';
import type { TrafficLimits } from './traffic-limits.js';

// Clients send nothing but the handshake.
const MAX_MESSAGE_BYTES = 10_000;
// Behind the engine guard's own timeout: the library's close would leave a
// polling connection that nobody reads waiting for another half minute.
const CONNECT_TIMEOUT_MS = JOIN_TIMEOUT_MS + 1000;
// Docker kills a container 10 seconds after asking it to stop.
const SHUTDOWN_GRACE_MS = 2000;
const PATH = '/socket.io/';

export type Middleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
) => void;

export interface TrackingIoSettings {
  corsOrigins: string[];
  trustProxy: boolean;
  limits: TrafficLimits;
  /** Put on every answer under `/socket.io/`. */
  securityHeaders: Middleware[];
}

/** The Socket.IO server's settings, some of which come from the environment. */
export class TrackingIoAdapter extends IoAdapter {
  // The HTTP server no longer counts these as its own to close.
  private readonly upgraded = new Set<Duplex>();

  constructor(
    private readonly server: HttpServer,
    private readonly settings: TrackingIoSettings,
  ) {
    super(server);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const { corsOrigins, trustProxy, limits } = this.settings;
    const settings: Partial<ServerOptions> = {
      serveClient: true,
      maxHttpBufferSize: MAX_MESSAGE_BYTES,
      connectTimeout: CONNECT_TIMEOUT_MS,
      cors: { origin: corsOrigins, credentials: false },
      // Before any session exists.
      allowRequest: (request: IncomingMessage, decide) => {
        const { origin, host } = request.headers;
        const forwardedProto = request.headers['x-forwarded-proto'];
        const allowed = isAllowedOrigin(
          origin,
          {
            host,
            encrypted: 'encrypted' in request.socket,
            forwardedProto: forwardedProto?.toString(),
            trustProxy,
          },
          corsOrigins,
        );
        if (!allowed) return decide(null, false);
        const address = limits.address(
          request.socket.remoteAddress,
          request.headers,
        );
        const room =
          limits.sessionAttempts.hit(address) &&
          limits.sessions.count(address) < limits.sessions.max &&
          server.engine.clientsCount < limits.maxConnections;
        decide(room ? null : 'Too many requests', room);
      },
    };
    // `allowRequest` runs only once this is assigned.
    const server: Server = super.createIOServer(port, {
      ...options,
      ...settings,
    } as ServerOptions) as Server;
    guardEngine(server, limits);
    this.secure(server);
    // Engine.IO asks `allowRequest` nothing about an upgrade that names a
    // session, so the connections themselves are counted. Ahead of its
    // listener: it finds a refused one already destroyed.
    this.server.prependListener(
      'upgrade',
      (request: IncomingMessage, socket: Duplex) => {
        const release = limits.upgrades.acquire(
          limits.address(request.socket.remoteAddress, request.headers),
        );
        if (!release) return socket.destroy();
        this.upgraded.add(socket);
        socket.once('close', () => {
          release();
          this.upgraded.delete(socket);
        });
      },
    );
    return server;
  }

  override async close(server: Server): Promise<void> {
    await closeWithGrace(
      () => super.close(server),
      () => {
        for (const socket of this.upgraded) socket.destroy();
        this.server.closeAllConnections();
      },
      SHUTDOWN_GRACE_MS,
    );
  }

  /** Sockets bypass Express, and with it the headers it sets. */
  private secure(server: Server): void {
    const { securityHeaders } = this.settings;
    for (const middleware of securityHeaders) server.engine.use(middleware);
    // The client script is served beside the engine, not through it.
    this.server.prependListener('request', (request, response) => {
      if (!request.url?.startsWith(PATH)) return;
      for (const middleware of securityHeaders) {
        middleware(request, response, () => {});
      }
    });
  }
}
