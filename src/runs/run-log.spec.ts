import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { FIXWELL_ID, HARBOURLINE_ID } from '../seed/data.js';
import { RunLog } from './run-log.js';

const logFor = (companies = ['fixwell', 'harbourline']) =>
  new RunLog({ get: () => companies } as unknown as ConfigService<Env, true>);

const run = (input: string) => ({
  input,
  output: 'done',
  durationMs: 1,
  ok: true,
});

describe('RunLog', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists the newest first, per skill', () => {
    const log = logFor();
    log.record('nestjs-rest-api', run('first'));
    log.record('nestjs-rest-api', run('second'));
    expect(log.list('nestjs-rest-api').map((r) => r.input)).toEqual([
      'second',
      'first',
    ]);
    expect(log.list('prisma-postgres')).toEqual([]);
  });

  it('keeps the newest 50 of each skill', () => {
    const log = logFor();
    for (let i = 0; i < 60; i++) log.record('nestjs-rest-api', run(`r${i}`));
    log.record('prisma-postgres', run('other'));
    const kept = log.list('nestjs-rest-api');
    expect(kept).toHaveLength(50);
    expect(kept[0]?.input).toBe('r59');
    expect(kept.at(-1)?.input).toBe('r10');
    expect(log.list('prisma-postgres')).toHaveLength(1);
  });

  it('has the shape of the contract', () => {
    const log = logFor();
    log.record('nestjs-rest-api', {
      input: 'in',
      output: 'out',
      durationMs: 1.6,
      ok: false,
      at: new Date('2026-12-24T10:00:00Z'),
    });
    expect(log.list('nestjs-rest-api')).toEqual([
      {
        at: '2026-12-24T10:00:00.000Z',
        input: 'in',
        output: 'out',
        duration_ms: 2,
        result: 'error',
      },
    ]);
  });

  it('masks on the way in, then cuts at 500 characters', () => {
    const log = logFor();
    log.record('nestjs-rest-api', {
      input: `jonah.penrose@example.com ${'é '.repeat(400)}`,
      output: `${'x '.repeat(247)}jonah.penrose@example.com`,
      durationMs: 0,
      ok: true,
    });
    const [kept] = log.list('nestjs-rest-api');
    expect(kept?.input.startsWith('j***@***.com é')).toBe(true);
    expect(Array.from(kept?.input ?? '')).toHaveLength(500);
    expect(kept?.output).toHaveLength(500);
    expect(kept?.output).not.toContain('jon');
  });

  it('replaces a run identical to the newest one of the feature', () => {
    const log = logFor();
    const at = (second: number) =>
      new Date(Date.UTC(2026, 11, 24, 10, 0, second));
    for (let i = 0; i < 10; i++) {
      log.record('nestjs-rest-api', { ...run('same'), at: at(i) });
    }
    log.record('prisma-postgres', run('same'));
    expect(log.list('nestjs-rest-api')).toMatchObject([
      { at: '2026-12-24T10:00:09.000Z', input: 'same' },
    ]);
    log.record('nestjs-rest-api', { ...run('same'), ok: false });
    log.record('nestjs-rest-api', { ...run('same'), output: 'other' });
    log.record('nestjs-rest-api', run('same'));
    expect(log.list('nestjs-rest-api')).toHaveLength(4);
  });

  it('strips control and format characters', () => {
    const log = logFor();
    log.record('nestjs-rest-api', {
      ...run('a\u202Eb\u200Bc\nd\u0000e'),
      output: 'jonah\u200B.penrose@example.com\u2066',
    });
    expect(log.list('nestjs-rest-api')).toMatchObject([
      { input: 'abcde', output: 'j***@***.com' },
    ]);
  });

  it('covers only the demo companies', () => {
    const log = logFor(['fixwell']);
    expect(log.covers(FIXWELL_ID)).toBe(true);
    expect(log.covers(HARBOURLINE_ID)).toBe(false);
    expect(log.covers('unknown')).toBe(false);
  });

  it('swallows a failure to record, warning at most once a minute', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const log = logFor();
    const fail = () => {
      throw new Error('broken');
    };
    expect(() => log.observe(fail)).not.toThrow();
    log.observe(fail);
    log.record('nestjs-rest-api', {
      ...run('bad'),
      at: new Date('nonsense'),
    });
    expect(warn).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_059_999);
    log.observe(fail);
    expect(warn).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_060_000);
    log.observe(fail);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(log.list('nestjs-rest-api')).toEqual([]);
  });
});
