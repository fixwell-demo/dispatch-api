import type { LatLng } from '../simulator/geo.js';
import {
  type BusyInterval,
  checkSlot,
  proposeSlots,
  type SlotTechnician,
} from './slots.js';

const place = (n: number): LatLng => ({ lat: n, lng: n });
const JOB = place(0);
const BASE = place(1);
const POSITION = place(2);
const EARLIER = place(3);
const LATER = place(4);

/** 10 minutes between any two different places, unless a pair says otherwise. */
const drives =
  (...exceptions: [from: LatLng, to: LatLng, minutes: number][]) =>
  (from: LatLng, to: LatLng): number => {
    const found = exceptions.find(([a, b]) => a === from && b === to);
    if (found) return found[2] * 60;
    return from === to ? 0 : 600;
  };

const today = (time: string) => new Date(`2026-12-24T${time}:00Z`);
const tomorrow = (time: string) => new Date(`2026-12-25T${time}:00Z`);
const NOW = today('06:00');

const technician = (changes: Partial<SlotTechnician> = {}): SlotTechnician => ({
  id: 'a',
  name: 'Tessa Marlowe',
  position: POSITION,
  base: BASE,
  busy: [],
  ...changes,
});

const busy = (start: Date, end: Date, location = EARLIER): BusyInterval => ({
  start,
  end,
  location,
});

type Input = Parameters<typeof proposeSlots>[0];

const propose = (
  changes: Partial<Omit<Input, 'job'>> & { minutes?: number } = {},
) => {
  const { minutes = 60, ...rest } = changes;
  return proposeSlots({
    job: { durationMinutes: minutes, location: JOB },
    now: NOW,
    after: tomorrow('00:00'),
    technicians: [technician()],
    driveSeconds: drives(),
    limit: 3,
    horizonDays: 7,
    ...rest,
  });
};

/** Start and origin of the only technician's proposal. */
const first = (
  changes: Partial<SlotTechnician>,
  input: Parameters<typeof propose>[0] = {},
) => {
  const [slot] = propose({ technicians: [technician(changes)], ...input });
  return slot && [slot.start.toISOString(), slot.comingFrom];
};
const at = (date: Date, comingFrom: string) => [date.toISOString(), comingFrom];

describe('proposeSlots', () => {
  describe('an empty day', () => {
    it('leaves the base at 08:00 and rounds up to 5 minutes', () => {
      expect(propose({ driveSeconds: drives([BASE, JOB, 7]) })).toEqual([
        {
          technicianId: 'a',
          technicianName: 'Tessa Marlowe',
          start: tomorrow('08:10'),
          end: tomorrow('09:10'),
          driveSecondsBefore: 420,
          comingFrom: 'BASE',
        },
      ]);
    });

    it('starts from the current position when asked for now', () => {
      const now = today('10:02');
      expect(first({}, { now, after: now })).toEqual(
        at(today('10:15'), 'CURRENT_POSITION'),
      );
    });

    it('leaves the current position at 08:00 when asked before that', () => {
      expect(first({}, { after: NOW })).toEqual(
        at(today('08:10'), 'CURRENT_POSITION'),
      );
    });

    it('starts from the base today when no position is known', () => {
      const now = today('10:00');
      expect(first({ position: null }, { now, after: now })).toEqual(
        at(today('10:10'), 'BASE'),
      );
    });

    it('honours `after`, leaving then', () => {
      expect(first({}, { after: tomorrow('13:02') })).toEqual(
        at(tomorrow('13:15'), 'BASE'),
      );
    });
  });

  it('honours `after` when an earlier job is done long before it', () => {
    const done = busy(tomorrow('08:00'), tomorrow('09:00'));
    expect(first({ busy: [done] }, { after: tomorrow('13:02') })).toEqual(
      at(tomorrow('13:05'), 'PREVIOUS_JOB'),
    );
  });

  // The API plans its proposals a few minutes ahead and books at the real time.
  it('stays bookable for the lead that `after` is ahead of now', () => {
    const now = today('10:00');
    const [slot] = propose({ now, after: today('10:05') });
    expect(slot?.start).toEqual(today('10:15'));
    const booked = (time: string) =>
      checkSlot(
        {
          job: { durationMinutes: 60, location: JOB },
          now: today(time),
          after: today(time),
          driveSeconds: drives(),
        },
        technician(),
        today('10:15'),
      );
    expect(booked('10:05')).not.toBeNull();
    expect(booked('10:06')).toBeNull();
  });

  describe('after a job that is long over, with no known position', () => {
    const now = today('14:47');
    const done = busy(today('09:00'), today('09:30'));
    const driveSeconds = drives([EARLIER, JOB, 65]);

    it('counts the drive from now, not from when that job ended', () => {
      expect(
        first(
          { position: null, busy: [done] },
          { now, after: now, driveSeconds },
        ),
      ).toEqual(at(today('15:55'), 'PREVIOUS_JOB'));
    });

    it('refuses a start the drive from now does not reach', () => {
      const check = (start: Date) =>
        checkSlot(
          {
            job: { durationMinutes: 60, location: JOB },
            now,
            after: now,
            driveSeconds,
          },
          technician({ position: null, busy: [done] }),
          start,
        );
      expect(check(today('15:50'))).toBeNull();
      expect(check(today('15:55'))).not.toBeNull();
    });
  });

  describe('between other jobs', () => {
    const morning = busy(tomorrow('08:00'), tomorrow('09:00'));
    const next = (time: string) =>
      busy(tomorrow(time), tomorrow('12:00'), LATER);

    it('fits a gap that holds both drives exactly', () => {
      expect(first({ busy: [morning, next('10:20')] })).toEqual(
        at(tomorrow('09:10'), 'PREVIOUS_JOB'),
      );
    });

    it('goes after the later job when the drive to it does not fit', () => {
      expect(first({ busy: [morning, next('10:15')] })).toEqual(
        at(tomorrow('12:10'), 'PREVIOUS_JOB'),
      );
    });

    it('counts the drive to the next job in that direction', () => {
      const result = first(
        { busy: [morning, next('10:20')] },
        { driveSeconds: drives([JOB, LATER, 30], [LATER, JOB, 5]) },
      );
      expect(result).toEqual(at(tomorrow('12:05'), 'PREVIOUS_JOB'));
    });

    it('counts the drive from the previous job in that direction', () => {
      const result = first(
        { busy: [morning] },
        { driveSeconds: drives([EARLIER, JOB, 45], [JOB, EARLIER, 5]) },
      );
      expect(result).toEqual(at(tomorrow('09:45'), 'PREVIOUS_JOB'));
    });

    it('goes before the first job of the day when there is room', () => {
      expect(first({ busy: [next('09:20')] })).toEqual(
        at(tomorrow('08:10'), 'BASE'),
      );
      expect(first({ busy: [next('09:15')] })).toEqual(
        at(tomorrow('12:10'), 'PREVIOUS_JOB'),
      );
    });

    it('drives from a nearer job rather than waiting on a far position', () => {
      const now = today('10:00');
      const result = first(
        { busy: [busy(today('10:05'), today('10:20'))] },
        {
          now,
          after: now,
          minutes: 30,
          driveSeconds: drives([POSITION, JOB, 60], [EARLIER, JOB, 5]),
        },
      );
      expect(result).toEqual(at(today('10:25'), 'PREVIOUS_JOB'));
    });

    it('drives from the latest earlier job, however they are listed', () => {
      const [slot] = propose({
        technicians: [
          technician({
            busy: [
              busy(tomorrow('09:00'), tomorrow('10:00'), LATER),
              busy(tomorrow('08:00'), tomorrow('08:30'), EARLIER),
            ],
          }),
        ],
        driveSeconds: drives([LATER, JOB, 20], [EARLIER, JOB, 5]),
      });
      expect(slot).toMatchObject({
        start: tomorrow('10:20'),
        driveSecondsBefore: 1200,
        comingFrom: 'PREVIOUS_JOB',
      });
    });

    it('is blocked from now by a started job', () => {
      const now = today('10:00');
      expect(
        first({ busy: [busy(now, today('12:00'))] }, { now, after: now }),
      ).toEqual(at(today('12:10'), 'PREVIOUS_JOB'));
    });

    it('ignores a job that ended before now when the position is known', () => {
      const now = today('10:00');
      expect(
        first(
          { busy: [busy(today('08:00'), today('09:55'))] },
          // Far enough that counting it would push the slot to 10:55.
          { now, after: now, driveSeconds: drives([EARLIER, JOB, 60]) },
        ),
      ).toEqual(at(today('10:10'), 'CURRENT_POSITION'));
    });
  });

  describe('the working day', () => {
    it('does not start before 08:00 after an early job', () => {
      const early = busy(tomorrow('06:00'), tomorrow('07:00'));
      expect(first({ busy: [early] })).toEqual(
        at(tomorrow('08:00'), 'PREVIOUS_JOB'),
      );
    });

    it('lets a job end at 18:00', () => {
      expect(first({}, { after: tomorrow('16:50') })).toEqual(
        at(tomorrow('17:00'), 'BASE'),
      );
    });

    it('rolls to the next day when the job cannot end by 18:00', () => {
      expect(first({}, { after: today('17:00') })).toEqual(
        at(tomorrow('08:10'), 'BASE'),
      );
    });

    it('takes a job that fills it, with no drive', () => {
      expect(first({ base: JOB }, { minutes: 600 })).toEqual(
        at(tomorrow('08:00'), 'BASE'),
      );
    });

    it('proposes nothing for a job longer than it', () => {
      expect(first({ base: JOB }, { minutes: 601 })).toBeUndefined();
    });

    it('gives up after `horizonDays`', () => {
      const full = ['25', '26'].map((day) =>
        busy(
          new Date(`2026-12-${day}T08:00:00Z`),
          new Date(`2026-12-${day}T18:00:00Z`),
        ),
      );
      expect(first({ busy: full }, { horizonDays: 2 })).toBeUndefined();
      expect(first({ busy: full }, { horizonDays: 3 })).toEqual([
        '2026-12-27T08:10:00.000Z',
        'BASE',
      ]);
    });
  });

  describe('several technicians', () => {
    const far = place(5);
    const technicians = [
      technician({ id: 'later', base: far }),
      technician({ id: 'z' }),
      technician({ id: 'far', base: LATER }),
      technician({ id: 'b' }),
    ];
    // `far` also starts at 08:10, after a longer drive than `b` and `z`.
    const driveSeconds = drives(
      [far, JOB, 30],
      [BASE, JOB, 7],
      [LATER, JOB, 9],
    );
    const ids = (limit: number) =>
      propose({ technicians, driveSeconds, limit }).map(
        (slot) => slot.technicianId,
      );

    it('gives one each, by start, then drive time, then id', () => {
      expect(ids(10)).toEqual(['b', 'z', 'far', 'later']);
    });

    it('gives at most `limit`', () => {
      expect(ids(2)).toEqual(['b', 'z']);
    });

    it('gives an empty list for no technician', () => {
      expect(propose({ technicians: [] })).toEqual([]);
    });
  });
});

describe('checkSlot', () => {
  const query = {
    job: { durationMinutes: 60, location: JOB },
    now: NOW,
    after: NOW,
    driveSeconds: drives(),
  };
  const morning = busy(tomorrow('09:00'), tomorrow('10:00'));
  const check = (start: Date) =>
    checkSlot(query, technician({ busy: [morning] }), start);

  it('accepts any start that fits, not only the earliest', () => {
    expect(check(tomorrow('14:35'))).toEqual({
      comingFrom: 'PREVIOUS_JOB',
      driveSecondsBefore: 600,
    });
  });

  it.each([
    ['before the drive from the base is done', tomorrow('08:05')],
    ['overlapping another job', tomorrow('09:30')],
    ['too close after another job', tomorrow('10:05')],
    ['ending after 18:00', tomorrow('17:05')],
    ['starting before 08:00', tomorrow('07:55')],
  ])('refuses a start %s', (_label, start) => {
    expect(check(start)).toBeNull();
  });

  it('refuses a start before `after` that would otherwise fit', () => {
    const late = { ...query, after: tomorrow('13:00') };
    const at = (start: Date) =>
      checkSlot(late, technician({ busy: [morning] }), start);
    expect(at(tomorrow('12:55'))).toBeNull();
    expect(at(tomorrow('13:00'))).not.toBeNull();
  });
});
