import type { LatLng } from '../simulator/geo.js';
import { isPending, type PendingJob, stackPending } from './pending.js';

const place = (n: number): LatLng => ({ lat: n, lng: n });
const BASE = place(1);
const POSITION = place(2);
const A = place(3);
const B = place(4);
const C = place(5);

/** Minutes of drive: ten times the difference, so each pair shows. */
const driveSeconds = (from: LatLng, to: LatLng) =>
  Math.abs(to.lat - from.lat) * 600;

const today = (time: string) => new Date(`2026-12-24T${time}:00Z`);
const NOW = today('10:00');

const job = (changes: Partial<PendingJob> = {}): PendingJob => ({
  reference: 'FW-1',
  status: 'ASSIGNED',
  scheduledStart: null,
  durationMinutes: 60,
  location: A,
  ...changes,
});

const stack = (jobs: PendingJob[], from = POSITION) =>
  stackPending(jobs, { now: NOW, from, driveSeconds }).map(
    ({ start, end, location }) => [
      start.toISOString().slice(11, 16),
      end.toISOString().slice(11, 16),
      location,
    ],
  );

describe('isPending', () => {
  it.each([
    ['under way', { status: 'IN_PROGRESS' as const }],
    ['on the way', { status: 'EN_ROUTE' as const }],
    ['overdue', { scheduledStart: today('09:59') }],
    ['without a planned start', {}],
  ])('takes a job %s', (_label, changes) => {
    expect(isPending(job(changes), NOW)).toBe(true);
  });

  it.each([NOW, today('12:00')])('leaves one planned for %s', (start) => {
    expect(isPending(job({ scheduledStart: start }), NOW)).toBe(false);
  });
});

describe('stackPending', () => {
  it('gives nothing for no work', () => {
    expect(stack([])).toEqual([]);
  });

  it('starts a job in progress now, with no drive', () => {
    expect(stack([job({ status: 'IN_PROGRESS' })])).toEqual([
      ['10:00', '11:00', A],
    ]);
  });

  // The interval begins when they set off: nothing fits in front of the drive.
  it.each([
    ['on the way', { status: 'EN_ROUTE' as const }],
    ['overdue', { scheduledStart: today('08:00') }],
    ['without a planned start', {}],
  ])('counts the drive to a job %s', (_label, changes) => {
    expect(stack([job(changes)])).toEqual([['10:00', '11:10', A]]);
  });

  it('sets off from the base when told to', () => {
    expect(stack([job()], BASE)).toEqual([['10:00', '11:20', A]]);
  });

  it('lays them end to end: started, overdue by start, then by reference', () => {
    const jobs = [
      job({ reference: 'FW-9', location: C }),
      job({ reference: 'FW-4', location: B }),
      job({ scheduledStart: today('09:00'), location: C }),
      job({ scheduledStart: today('08:00'), location: B }),
      job({ status: 'IN_PROGRESS', location: A }),
    ];
    expect(stack(jobs)).toEqual([
      ['10:00', '11:00', A],
      ['11:00', '12:10', B], // overdue since 08:00, 10 minutes away
      ['12:10', '13:20', C], // overdue since 09:00
      ['13:20', '14:30', B], // FW-4
      ['14:30', '15:40', C], // FW-9
    ]);
  });

  it('takes overdue jobs of one start by reference', () => {
    const scheduledStart = today('08:00');
    const jobs = [
      job({ reference: 'FW-2', scheduledStart, location: B }),
      job({ reference: 'FW-1', scheduledStart, location: A }),
    ];
    expect(stack(jobs).map(([, , location]) => location)).toEqual([A, B]);
  });
});
