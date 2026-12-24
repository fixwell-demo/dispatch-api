// What is enforced on the Engine.IO connection, below the namespaces.
import type { Server, Socket } from 'socket.io';
import type { TrafficLimits } from './traffic-limits.js';

export type Connection = Socket['conn'];

/** A connection that has not joined `/tracking` by then is closed. */
export const JOIN_TIMEOUT_MS = 10_000;
// How long a close may wait for queued packets to be read.
const CLOSE_GRACE_MS = 2000;

const joined = new WeakSet<Connection>();
const throttled = new WeakSet<Connection>();

export const markJoined = (connection: Connection): void => {
  joined.add(connection);
};

/** Its latest join was over the rate limit. */
export const isThrottled = (connection: Connection): boolean =>
  throttled.has(connection);

/**
 * Sends what is queued and closes; a client that does not read it is cut off
 * after a moment.
 */
export function closeConnection(connection: Connection): void {
  connection.close();
  setTimeout(() => connection.close(true), CLOSE_GRACE_MS).unref();
}

/** An Engine.IO packet as received; only a `message` reaches Socket.IO. */
interface Packet {
  type: string;
  data?: unknown;
}

/** A Socket.IO CONNECT or DISCONNECT: all that a client has to say. */
const isJoinOrLeave = (data: unknown): boolean =>
  typeof data === 'string' && (data.startsWith('0') || data.startsWith('1'));

/**
 * Counts each connection, times it out, closes it on anything but a join or a
 * leave, and rate limits its joins.
 */
export function guardEngine(server: Server, limits: TrafficLimits): void {
  server.engine.on('connection', (connection: Connection) => {
    const address = limits.address(
      connection.remoteAddress,
      connection.request.headers,
    );
    const release = limits.sessions.acquire(address);
    // Requests that passed `allowRequest` together can overshoot either maximum.
    if (!release || server.engine.clientsCount > limits.maxConnections) {
      release?.();
      return connection.close(true);
    }
    const timer = setTimeout(() => {
      if (!joined.has(connection)) connection.close(true);
    }, JOIN_TIMEOUT_MS);
    connection.once('close', () => {
      clearTimeout(timer);
      release();
    });
    // `packet` comes before `data`, on which Socket.IO parses: closing here
    // costs nothing but the read, whatever the message holds.
    connection.on('packet', ({ type, data }: Packet) => {
      if (type === 'message' && !isJoinOrLeave(data)) connection.close(true);
    });
    let joins = 0;
    connection.on('data', (data: unknown) => {
      // A Socket.IO CONNECT packet, for any namespace.
      if (typeof data !== 'string' || !data.startsWith('0')) return;
      joins += 1;
      // Socket.IO refuses a namespace it does not serve without any hook.
      const [namespace = ''] = data.slice(1).split(',');
      if (namespace.startsWith('/') && !server._nsps.has(namespace)) {
        setImmediate(() => closeConnection(connection));
      }
      if (limits.joinAttempts.hit(address)) return;
      throttled.add(connection);
      // A first join is told why. More on one connection is a flood, and
      // closing at once drops the rest of it.
      if (joins > 1) connection.close(true);
      else setImmediate(() => closeConnection(connection));
    });
  });
}
