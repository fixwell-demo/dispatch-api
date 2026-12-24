import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { COMPANIES } from '../seed/data.js';
import { mask } from './mask.js';

/** The features whose runs are shown, by their slug in `showcase.yml`. */
export const SKILLS = [
  'nestjs-rest-api',
  'prisma-postgres',
  'socketio-realtime',
  'drive-time-scheduling',
] as const;

export type Skill = (typeof SKILLS)[number];

/** As `contracts/runs.schema.json` has it. */
export interface Run {
  at: string;
  input: string;
  output: string;
  duration_ms: number;
  result: 'ok' | 'error';
}

export interface NewRun {
  input: string;
  output: string;
  durationMs: number;
  ok: boolean;
  at?: Date;
}

const KEPT = 50;
const MAX_LENGTH = 500;
const WARNING_EVERY_MS = 60_000;

// Characters, not UTF-16 units.
const cut = (text: string) =>
  text.length <= MAX_LENGTH
    ? text
    : Array.from(text).slice(0, MAX_LENGTH).join('');

/** Characters that are not seen, or reorder those that are. */
const UNSEEN = /[\p{Cc}\p{Cf}]/gu;
const clean = (text: string) => cut(mask(text.replace(UNSEEN, '')));

/**
 * The last runs of each feature, in memory, for anyone to read. Everything is
 * masked on its way in, and recording never throws.
 */
@Injectable()
export class RunLog {
  private readonly logger = new Logger(RunLog.name);
  /** Newest first. */
  private readonly runs = new Map<Skill, Run[]>();
  private readonly covered: ReadonlySet<string>;
  private warnedAt = -Infinity;

  constructor(config: ConfigService<Env, true>) {
    const demo = config.get('DEMO_COMPANIES', { infer: true });
    // From the fixtures, so that no run has to ask the database.
    this.covered = new Set(
      COMPANIES.filter(({ slug }) => demo.includes(slug)).map(({ id }) => id),
    );
  }

  /** Whether runs of this company may be shown: only the demo companies'. */
  covers(companyId: string): boolean {
    return this.covered.has(companyId);
  }

  record(
    skill: Skill,
    { input, output, durationMs, ok, at = new Date() }: NewRun,
  ): void {
    this.observe(() => {
      const run: Run = {
        at: at.toISOString(),
        input: clean(input),
        output: clean(output),
        duration_ms: Math.max(0, Math.round(durationMs)),
        result: ok ? 'ok' : 'error',
      };
      const [newest, ...older] = this.runs.get(skill) ?? [];
      // A repeat takes the place of its like, so it cannot push the rest out.
      const repeat =
        newest?.input === run.input &&
        newest.output === run.output &&
        newest.result === run.result;
      const before = repeat || !newest ? older : [newest, ...older];
      this.runs.set(skill, [run, ...before].slice(0, KEPT));
    });
  }

  /** For putting a run together: a failure must not reach what is observed. */
  observe(recording: () => void): void {
    try {
      recording();
    } catch (error) {
      if (Date.now() - this.warnedAt < WARNING_EVERY_MS) return;
      this.warnedAt = Date.now();
      this.logger.warn(
        `A run could not be recorded; more within a minute are not logged: ${String(error)}`,
      );
    }
  }

  list(skill: Skill): Run[] {
    return [...(this.runs.get(skill) ?? [])];
  }
}
