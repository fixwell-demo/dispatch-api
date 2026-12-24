import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AddressInfo, Server } from 'node:net';
import { io, type ManagerOptions, type Socket } from 'socket.io-client';
import type { SocketOptions } from 'socket.io-client';

export interface ConnectOptions {
  token?: string;
  origin?: string;
  /** Default `/tracking`. */
  namespace?: string;
  /** Anything else the client takes. */
  client?: Partial<ManagerOptions & SocketOptions>;
}

// Filled from before the connection, so that no event can be missed.
const inboxes = new WeakMap<Socket, [string, unknown][]>();

/** The address of the app, which starts listening on the first call. */
export async function baseUrl(app: NestExpressApplication): Promise<string> {
  const server = app.getHttpServer() as Server;
  if (!server.listening) await app.listen(0, '127.0.0.1');
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

/** Resolves once connected; rejects with the `connect_error` otherwise. */
export async function connectSocket(
  app: NestExpressApplication,
  { token, origin, namespace = '/tracking', client }: ConnectOptions = {},
): Promise<Socket> {
  const socket = io(`${await baseUrl(app)}${namespace}`, {
    auth: token === undefined ? {} : { token },
    ...(origin === undefined ? {} : { extraHeaders: { origin } }),
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    ...client,
  });
  const inbox: [string, unknown][] = [];
  inboxes.set(socket, inbox);
  socket.onAny((name: string, payload: unknown) => {
    inbox.push([name, payload]);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.disconnect();
      reject(error);
    });
  });
}

/** The oldest unread event of this name; rejects if none arrives in time. */
export async function nextEvent<T = unknown>(
  socket: Socket,
  name: string,
  timeoutMs = 3000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const inbox = inboxes.get(socket) ?? [];
  for (;;) {
    const index = inbox.findIndex(([event]) => event === name);
    if (index >= 0) return inbox.splice(index, 1)[0]?.[1] as T;
    if (Date.now() >= deadline) throw new Error(`No ${name} event`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
