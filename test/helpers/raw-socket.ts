// A WebSocket client written on `node:net`, for what a well-behaved client
// cannot do: send any packet, many in one write, and ignore a close frame.
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';

export interface RawSocket {
  /** The text messages received, oldest first. */
  messages: string[];
  send(...messages: string[]): void;
  sendBinary(data: Buffer): void;
  /** Resolves when the server sends a close frame or ends the connection. */
  closed: Promise<void>;
  destroy(): void;
}

// A client's frames are masked; a key of zeros leaves the payload as it is.
function frame(data: string | Buffer): Buffer {
  const payload = Buffer.from(data);
  const opcode = typeof data === 'string' ? 0x81 : 0x82;
  const header =
    payload.length < 126
      ? Buffer.from([opcode, 0x80 | payload.length])
      : Buffer.from([
          opcode,
          0x80 | 126,
          payload.length >> 8,
          payload.length & 0xff,
        ]);
  return Buffer.concat([header, Buffer.alloc(4), payload]);
}

export function rawSocket(
  baseUrl: string,
  { sid }: { sid?: string } = {},
): Promise<RawSocket> {
  const { hostname, port, host } = new URL(baseUrl);
  const tcp = connect(Number(port), hostname);
  const messages: string[] = [];
  let onClosed = () => {};
  const closed = new Promise<void>((resolve) => (onClosed = resolve));
  let buffer = Buffer.alloc(0);
  let upgraded = false;

  const socket: RawSocket = {
    messages,
    closed,
    send: (...texts) => void tcp.write(Buffer.concat(texts.map(frame))),
    sendBinary: (data) => void tcp.write(frame(data)),
    destroy: () => void tcp.destroy(),
  };

  // Server frames are unmasked, and none here is over 64 KiB.
  const readFrames = () => {
    while (buffer.length >= 2) {
      const short = (buffer[1] ?? 0) & 0x7f;
      const start = short === 126 ? 4 : short === 127 ? 10 : 2;
      if (buffer.length < start) return;
      const length =
        short === 126
          ? buffer.readUInt16BE(2)
          : short === 127
            ? Number(buffer.readBigUInt64BE(2))
            : short;
      if (buffer.length < start + length) return;
      const opcode = (buffer[0] ?? 0) & 0x0f;
      if (opcode === 1) {
        messages.push(buffer.toString('utf8', start, start + length));
      }
      if (opcode === 8) onClosed();
      buffer = buffer.subarray(start + length);
    }
  };

  return new Promise((resolve, reject) => {
    tcp.on('error', reject);
    tcp.on('close', () => {
      onClosed();
      reject(new Error('closed before the upgrade'));
    });
    tcp.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const status = buffer.toString('utf8', 0, buffer.indexOf('\r\n'));
        if (!status.includes(' 101 ')) return reject(new Error(status));
        buffer = buffer.subarray(end + 4);
        upgraded = true;
        resolve(socket);
      }
      readFrames();
    });
    tcp.write(
      [
        `GET /socket.io/?EIO=4&transport=websocket${sid ? `&sid=${sid}` : ''} HTTP/1.1`,
        `Host: ${host}`,
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        '',
        '',
      ].join('\r\n'),
    );
  });
}

/** The Socket.IO packet that asks to join a namespace. */
export const joinPacket = (token: string, namespace = '/tracking'): string =>
  `0${namespace},${JSON.stringify({ token })}`;

/** As `joinPacket`, inside an Engine.IO message. */
export const joinMessage = (token: string, namespace = '/tracking'): string =>
  `4${joinPacket(token, namespace)}`;

export const LEAVE_MESSAGE = '41/tracking,';
