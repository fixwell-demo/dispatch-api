import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AssignJobDto } from './assign-job.dto.js';
import { ChangeJobStatusDto } from './change-job-status.dto.js';
import { CreateJobDto } from './create-job.dto.js';
import { ListJobsQuery } from './list-jobs.query.js';
import { UpdateJobDto } from './update-job.dto.js';

const valid = {
  reference: 'FW-1001',
  title: 'Replace kitchen tap',
  trade: 'PLUMBING',
  customerName: 'Orla Penhallow',
  address: '14 Copperfern Lane, Northbay',
  lat: 38.24,
  lng: -122.64,
  scheduledStart: '2026-12-24T09:30:00Z',
  durationMinutes: 60,
};

async function invalid<T extends object>(
  dto: new () => T,
  payload: object,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, payload), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((error) => error.property);
}

const badDates = [
  'tomorrow',
  '2026-12-24',
  // No offset: the answer would depend on the server's time zone.
  '2026-12-24T09:30:00',
  '2026-02-30T09:30:00Z',
  '2026-W52-1T09:30:00Z',
  '2026-12-24T24:30:00Z',
  '2026-12-24T09:30:00+99:00',
  '+010000-01-01T00:00:00Z',
  '0000-01-01T00:00:00Z',
  1_798_000_000,
];

describe('CreateJobDto', () => {
  const check = (changes: object) =>
    invalid(CreateJobDto, { ...valid, ...changes });

  it.each([
    {},
    { scheduledStart: undefined },
    { scheduledStart: '2026-12-24T09:30+02:00' },
    { scheduledStart: '2026-12-24T09:30:00.123-05:00' },
    { reference: 'ABCD-123456' },
    { durationMinutes: 15 },
    { durationMinutes: 480 },
  ])('accepts %j', async (changes) => {
    await expect(check(changes)).resolves.toEqual([]);
  });

  it.each([
    ['reference', { reference: 'fw-1' }],
    ['reference', { reference: 'FW-12' }],
    ['reference', { reference: 'TOOLONG-123' }],
    ['reference', { reference: 'FW-1001\n' }],
    ['title', { title: '  ' }],
    ['title', { title: 'a'.repeat(121) }],
    ['customerName', { customerName: 'a'.repeat(81) }],
    ['address', { address: 'a'.repeat(201) }],
    ['address', { address: 'a\nb' }],
    ['trade', { trade: 'ROOFING' }],
    ['lat', { lat: 91 }],
    ['lat', { lat: '38' }],
    ['lng', { lng: -181 }],
    ['durationMinutes', { durationMinutes: 14 }],
    ['durationMinutes', { durationMinutes: 481 }],
    ['durationMinutes', { durationMinutes: 60.5 }],
    ['scheduledStart', { scheduledStart: null }],
    ['status', { status: 'ASSIGNED' }],
    ['technicianId', { technicianId: 'x' }],
    ['companyId', { companyId: 'x' }],
  ])('rejects %s: %j', async (property, changes) => {
    await expect(check(changes)).resolves.toEqual([property]);
  });

  it.each(badDates)('rejects the start %j', async (scheduledStart) => {
    await expect(check({ scheduledStart })).resolves.toEqual([
      'scheduledStart',
    ]);
  });
});

describe('UpdateJobDto', () => {
  const check = (payload: object) => invalid(UpdateJobDto, payload);

  it.each([
    { title: 'New title' },
    { address: '1 Sorrel Bank, Northbay' },
    { lat: 0 },
    { lng: 0 },
    { scheduledStart: '2026-12-24T09:30:00Z' },
    { scheduledStart: null },
    { durationMinutes: 90 },
  ])('accepts %j', async (payload) => {
    await expect(check(payload)).resolves.toEqual([]);
  });

  it.each([
    ['title', { title: null }],
    ['address', { address: null }],
    ['lat', { lat: null }],
    ['lng', { lng: null }],
    ['durationMinutes', { durationMinutes: null }],
    ['scheduledStart', { scheduledStart: 'soon' }],
    ['reference', { title: 'a', reference: 'FW-9999' }],
    ['trade', { title: 'a', trade: 'CLEANING' }],
    ['status', { title: 'a', status: 'COMPLETED' }],
    ['customerName', { title: 'a', customerName: 'b' }],
  ])('rejects %s: %j', async (property, payload) => {
    await expect(check(payload)).resolves.toEqual([property]);
  });
});

describe('AssignJobDto', () => {
  it.each([{}, { technicianId: '1' }, { technicianId: null }])(
    'rejects %j',
    async (payload) => {
      await expect(invalid(AssignJobDto, payload)).resolves.toEqual([
        'technicianId',
      ]);
    },
  );
});

describe('ChangeJobStatusDto', () => {
  const check = (status: unknown) => invalid(ChangeJobStatusDto, { status });

  it.each(['EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])(
    'accepts %s',
    async (status) => {
      await expect(check(status)).resolves.toEqual([]);
    },
  );

  it.each(['ASSIGNED', 'UNASSIGNED', 'NOPE', undefined, null])(
    'rejects %s',
    async (status) => {
      await expect(check(status)).resolves.toEqual(['status']);
    },
  );
});

describe('ListJobsQuery', () => {
  const check = (payload: object) => invalid(ListJobsQuery, payload);

  it('accepts a range, including an empty one', async () => {
    const at = '2026-12-24T09:30:00Z';
    await expect(check({ from: at, to: at })).resolves.toEqual([]);
    await expect(check({ from: at })).resolves.toEqual([]);
    await expect(check({ to: at })).resolves.toEqual([]);
  });

  it.each([
    ['status', { status: 'NOPE' }],
    ['trade', { trade: 'NOPE' }],
    ['technicianId', { technicianId: '1' }],
    ['from', { from: '2026-12-24' }],
    ['to', { to: 'x' }],
    ['to', { from: '2026-12-25T00:00:00Z', to: '2026-12-24T00:00:00Z' }],
    ['from', { from: ['2026-12-24T00:00:00Z', '2026-12-24T00:00:00Z'] }],
    ['limit', { limit: '101' }],
  ])('rejects %s: %j', async (property, payload) => {
    await expect(check(payload)).resolves.toEqual([property]);
  });

  it('compares the two ends as instants, not as text', async () => {
    await expect(
      check({
        from: '2026-12-24T10:00:00+02:00',
        to: '2026-12-24T09:00:00Z',
      }),
    ).resolves.toEqual([]);
  });
});
