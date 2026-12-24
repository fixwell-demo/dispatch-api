import { jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Clock } from '../clock.js';
import { BookSlotDto } from './book-slot.dto.js';
import { ListSlotsQuery } from './list-slots.query.js';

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

beforeAll(() => {
  jest
    .spyOn(Clock.prototype, 'now')
    .mockImplementation(() => new Date('2026-12-24T10:00:00Z'));
});

afterAll(() => {
  jest.restoreAllMocks();
});

const LAST_ALLOWED = '2027-01-23T10:00:00Z'; // 30 days ahead
const TOO_FAR = '2027-01-24T10:00:00Z';
// A booking may also be anywhere the 7 day search after `after` can reach.
const LAST_BOOKABLE = '2027-01-30T10:00:00Z'; // 37 days ahead
const TOO_FAR_TO_BOOK = '2027-01-30T10:05:00Z';

describe('ListSlotsQuery', () => {
  const check = (payload: object) => invalid(ListSlotsQuery, payload);

  it('defaults to three proposals', () => {
    expect(plainToInstance(ListSlotsQuery, {}).limit).toBe(3);
  });

  it.each([
    {},
    { limit: '1' },
    { limit: '10' },
    { after: '2020-01-01T00:00:00Z' },
    { after: '2026-12-25T09:00:00+02:00' },
    { after: LAST_ALLOWED },
  ])('accepts %j', async (payload) => {
    await expect(check(payload)).resolves.toEqual([]);
  });

  it.each([
    ['limit', { limit: '0' }],
    ['limit', { limit: '11' }],
    ['limit', { limit: '2.5' }],
    ['limit', { limit: 'all' }],
    ['after', { after: 'tomorrow' }],
    ['after', { after: '2026-12-25T09:00:00' }],
    ['after', { after: TOO_FAR }],
    ['companyId', { companyId: 'x' }],
  ])('rejects %s: %j', async (property, payload) => {
    await expect(check(payload)).resolves.toEqual([property]);
  });
});

describe('BookSlotDto', () => {
  const valid = {
    technicianId: '0193f000-0000-7000-8001-000000000001',
    start: '2026-12-25T09:05:00Z',
  };
  const check = (changes: object) =>
    invalid(BookSlotDto, { ...valid, ...changes });

  it.each([
    {},
    { start: '2026-12-25T09:00:00.000+02:00' },
    { start: LAST_BOOKABLE },
    // In the past: well formed, and the booking answers that it is gone.
    { start: '2026-12-24T09:00:00Z' },
  ])('accepts %j', async (changes) => {
    await expect(check(changes)).resolves.toEqual([]);
  });

  it.each([
    ['technicianId', { technicianId: undefined }],
    ['technicianId', { technicianId: '1' }],
    ['start', { start: undefined }],
    ['start', { start: null }],
    ['start', { start: '2026-12-25' }],
    ['start', { start: '2026-12-25T09:02:00Z' }],
    ['start', { start: '2026-12-25T09:05:30Z' }],
    ['start', { start: '2026-12-25T09:05:00.001Z' }],
    ['start', { start: TOO_FAR_TO_BOOK }],
    ['companyId', { companyId: 'x' }],
  ])('rejects %s: %j', async (property, changes) => {
    await expect(check(changes)).resolves.toEqual([property]);
  });
});
