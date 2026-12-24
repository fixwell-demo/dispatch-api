import type { RawBodyRequest } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const INBOUND_EVENT_PATH = '/events/job-assigned';
const MAX_BYTES = 64 * 1024;

/**
 * Takes the body of an inbound event as the bytes received, whatever its type
 * or encoding, and answers nothing: the signature has to be checked before
 * anything is said about them. Too long a body is left out, so no signature
 * holds. Reading it here also keeps the global parsers off it.
 */
export function readInboundBody(
  request: RawBodyRequest<Request>,
  _response: Response,
  next: NextFunction,
): void {
  if (request.method !== 'POST') return next();
  const chunks: Buffer[] = [];
  let length = 0;
  request.on('data', (chunk: Buffer) => {
    length += chunk.length;
    if (length <= MAX_BYTES) chunks.push(chunk);
    else chunks.length = 0;
  });
  // A request cut off has nobody left to answer.
  request.on('error', () => undefined);
  request.on('end', () => {
    if (length <= MAX_BYTES) request.rawBody = Buffer.concat(chunks);
    next();
  });
}
