import { STATUS_CODES } from 'node:http';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  RequestMethod,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import type { Response } from 'express';
import { type Observable, tap } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth-context.js';
import { SCOPES } from '../auth/scopes.js';
import {
  JobStatus,
  TechnicianStatus,
  Trade,
} from '../generated/prisma/enums.js';
import { RunLog } from './run-log.js';

/**
 * The query and body properties the routes take. Any other name is the caller's
 * own text and is only counted.
 */
const KNOWN_KEYS = new Set(
  (
    'limit offset status trade technicianId from to after start name email ' +
    'phone trades baseLat baseLng reference title customerName address lat ' +
    'lng scheduledStart durationMinutes'
  ).split(' '),
);

const STATUSES: unknown[] = [
  ...Object.values(JobStatus),
  ...Object.values(TechnicianStatus),
];
const TRADES: unknown[] = Object.values(Trade);

/** The only values shown: ones that can say nothing but what they are. */
const SHOWN: Record<string, (value: unknown) => boolean> = {
  status: (value) => STATUSES.includes(value),
  trade: (value) => TRADES.includes(value),
  limit: (value) => /^\d{1,3}$/.test(String(value)),
};

// Anything else may have its own idea of what `String` makes of it.
const isPlain = (value: unknown): value is string | number =>
  typeof value === 'string' || Number.isFinite(value);

function describeKeys(sent: unknown): string[] {
  if (typeof sent !== 'object' || sent === null) return [];
  const entries = Object.entries(sent);
  const known = entries
    .filter(
      ([key, value]) =>
        KNOWN_KEYS.has(key) && (!Object.hasOwn(SHOWN, key) || isPlain(value)),
    )
    .map(([key, value]) =>
      SHOWN[key]?.(value) ? `${key}=${String(value)}` : key,
    );
  const others = entries.length - known.length;
  return others ? [...known, `+${others} other`] : known;
}

interface Answer {
  data?: unknown[];
  total?: number;
  slots?: unknown[];
  job?: { reference: string };
  reference?: string;
  name?: string;
  status?: string;
}

/** A count, a reference or a status; never a whole row, never a name. */
function summarise(answer: Answer = {}): string {
  const { data, total, slots, job, reference, name, status } = answer;
  if (data) return `${data.length} of ${total}`;
  if (slots) return `${job?.reference} ${slots.length} slots`;
  if (reference) return `${reference} ${status}`;
  // Only a technician has a name.
  if (name) return `technician ${status}`;
  return '';
}

/**
 * Records the requests of a controller that a token of a demo company got
 * through: what was asked by route and property names, what was answered by
 * status and a summary. Refused requests never reach an interceptor; of a
 * read-only token, a 4xx answer is not recorded either.
 */
@Injectable()
export class HttpRunInterceptor implements NestInterceptor {
  constructor(private readonly runs: RunLog) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    if (!request.auth || !this.runs.covers(request.auth.companyId)) {
      return next.handle();
    }
    const started = performance.now();
    let answer: Answer | undefined;
    const response = http.getResponse<Response>();
    // Once answered, the status is final, whatever filters made of an error.
    response.once('finish', () => {
      this.runs.observe(() => {
        const status = response.statusCode;
        const ok = status < 400;
        // A visitor's mistakes are not worth showing, and could be sent to push
        // everything else out.
        const readOnly = !request.auth?.scopes.includes(SCOPES.write);
        if (!ok && status < 500 && readOnly) return;
        const text = ok ? summarise(answer) : (STATUS_CODES[status] ?? '');
        this.runs.record('nestjs-rest-api', {
          input: this.input(context, request),
          output: `${status} ${text}`.trim(),
          durationMs: performance.now() - started,
          ok,
        });
      });
    });
    return next.handle().pipe(
      tap((value) => {
        answer = value as Answer;
      }),
    );
  }

  /** The route as declared, so that no part of the URL sent gets in. */
  private input(
    context: ExecutionContext,
    request: AuthenticatedRequest,
  ): string {
    const handler = context.getHandler();
    const path = [context.getClass(), handler]
      .map((target) => Reflect.getMetadata(PATH_METADATA, target) as string)
      .join('/')
      .replace(/\/+/g, '/')
      .replace(/^\/?/, '/')
      .replace(/(?<=.)\/$/, '');
    const method =
      RequestMethod[
        Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
      ];
    return [
      method,
      path,
      ...describeKeys(request.query),
      ...describeKeys(request.body),
    ].join(' ');
  }
}
