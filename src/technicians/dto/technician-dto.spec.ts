import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTechnicianDto } from './create-technician.dto.js';
import { ListTechniciansQuery } from './list-technicians.query.js';
import { UpdateTechnicianDto } from './update-technician.dto.js';

const valid = {
  name: 'Maria Holt',
  email: 'maria.holt@example.com',
  phone: '555-0150',
  trades: ['PLUMBING', 'CLEANING'],
  baseLat: 38.24,
  baseLng: -122.64,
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

describe('CreateTechnicianDto', () => {
  const check = (changes: object) =>
    invalid(CreateTechnicianDto, { ...valid, ...changes });

  it('accepts a valid technician', async () => {
    await expect(check({})).resolves.toEqual([]);
  });

  it.each([
    ['another stored-style phone', { phone: '555-0199' }],
    ['a valid email outside example.com', { email: 'maria@fixwell.test' }],
    ['a name of 80 characters', { name: 'a'.repeat(80) }],
    ['80 characters outside the basic plane', { name: '\u{1F527}'.repeat(80) }],
    ['80 characters padded with spaces', { name: ` ${'a'.repeat(80)} ` }],
  ])('accepts %s', async (_label, changes) => {
    await expect(check(changes)).resolves.toEqual([]);
  });

  it('trims the spaces around a name', () => {
    const dto = plainToInstance(CreateTechnicianDto, {
      ...valid,
      name: '  Maria Holt ',
    });
    expect(dto.name).toBe('Maria Holt');
  });

  it('describes a bad name in one message', async () => {
    const errors = await validate(
      plainToInstance(CreateTechnicianDto, { ...valid, name: '  ' }),
    );
    expect(Object.values(errors[0]?.constraints ?? {})).toEqual([
      'name must be a single line of 1 to 80 characters',
    ]);
  });

  it.each([
    ['phone', { phone: '555-0200' }],
    ['phone', { phone: '555-01000' }],
    ['email', { email: 'not-an-email' }],
    ['email', { email: `a@${'b'.repeat(60)}.${'c'.repeat(60)}.test` }],
    ['trades', { trades: [] }],
    ['trades', { trades: ['PLUMBING', 'PLUMBING'] }],
    ['trades', { trades: ['ROOFING'] }],
    ['trades', { trades: 'PLUMBING' }],
    ['baseLat', { baseLat: 91 }],
    ['baseLat', { baseLat: '38' }],
    ['baseLng', { baseLng: -181 }],
    ['name', { name: 'a'.repeat(81) }],
    ['name', { name: '' }],
    ['name', { name: 'a\u0000b' }],
    ['name', { name: '   ' }],
    ['name', { name: '\u200b' }],
    ['name', { name: 'Maria\nHolt' }],
    ['name', { name: 'Maria Holt\n' }],
    ['name', { name: 'Maria\u2028Holt' }],
    ['name', { name: 'Maria\tHolt' }],
    ['name', { name: 'a\ud800' }],
    ['name', { name: 7 }],
    ['email', { email: 'a\ud800@example.com' }],
    ['email', { email: 'a@exam\udc00ple.com' }],
    ['name', { name: undefined }],
    ['companyId', { companyId: 'x' }],
  ])('rejects %s: %j', async (property, changes) => {
    await expect(check(changes)).resolves.toEqual([property]);
  });
});

describe('UpdateTechnicianDto', () => {
  const check = (payload: object) => invalid(UpdateTechnicianDto, payload);

  it.each([
    { name: 'Maria Holt' },
    { phone: '555-0150' },
    { trades: ['CLEANING'] },
    { status: 'OFF_DUTY' },
    { status: 'AVAILABLE' },
    { baseLat: 0 },
    { baseLng: 0 },
  ])('accepts %j', async (payload) => {
    await expect(check(payload)).resolves.toEqual([]);
  });

  it.each([
    ['name', { name: null }],
    ['phone', { phone: null }],
    ['trades', { trades: null }],
    ['status', { status: null }],
    ['baseLat', { baseLat: null }],
    ['baseLng', { baseLng: null }],
    ['status', { status: 'NOPE' }],
    // Set by the jobs flow only.
    ['status', { status: 'EN_ROUTE' }],
    ['status', { status: 'ON_JOB' }],
    ['email', { name: 'Maria Holt', email: 'maria@example.com' }],
  ])('rejects %s: %j', async (property, payload) => {
    await expect(check(payload)).resolves.toEqual([property]);
  });
});

describe('ListTechniciansQuery', () => {
  const check = (payload: object) => invalid(ListTechniciansQuery, payload);

  it('defaults to the first 20', () => {
    expect(plainToInstance(ListTechniciansQuery, {})).toMatchObject({
      limit: 20,
      offset: 0,
    });
  });

  it.each([
    ['limit', { limit: '0' }],
    ['limit', { limit: '101' }],
    ['limit', { limit: '1.5' }],
    ['offset', { offset: '-1' }],
    ['offset', { offset: '1e30' }],
    ['status', { status: ['AVAILABLE', 'ON_JOB'] }],
  ])('rejects %s: %j', async (property, payload) => {
    await expect(check(payload)).resolves.toEqual([property]);
  });
});
