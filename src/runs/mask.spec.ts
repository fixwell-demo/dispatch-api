import { mask } from './mask.js';

const JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl';

describe('mask', () => {
  it('masks every word of a known name, whatever its case', () => {
    const names = ['Jonah Penrose'];
    expect(mask('Jonah Penrose', { names })).toBe('J**** P******');
    expect(mask('200 Jonah Penrose AVAILABLE', { names })).toBe(
      '200 J**** P****** AVAILABLE',
    );
    expect(mask('JONAH and penrose', { names })).toBe('J**** and p******');
    // Only whole words.
    expect(mask('Jonahs', { names })).toBe('Jonahs');
  });

  it('takes a name as text, not as a pattern', () => {
    expect(mask('(a+) b.c bxc', { names: ['(a+) b.c'] })).toBe('**** b** bxc');
  });

  it.each([
    ['a name of one-letter words', 'b u y', '200 b u y', '200 * * *'],
    ['a right-to-left override', '\u202Eevil', '\u202Eevil x', '***** x'],
    ['a first character that is no letter', '-Ann', 'hi -Ann', 'hi ****'],
    [
      'a part of another word',
      'Lee Lee-Zarter',
      'Lee Lee-Zarter',
      'L** L*********',
    ],
  ])('masks %s', (_label, name, input, masked) => {
    expect(mask(input, { names: [name] })).toBe(masked);
  });

  it.each([
    ['jonah.penrose@example.com', 'j***@***.com'],
    ["to o'brien@mail.example.org.", 'to o***@***.org.'],
    ['call 555-0101', 'call ***-**01'],
    ['+1 (415) 555-0123 now', '***-**23 now'],
    ['4155550123', '***-**23'],
    ['at 14 Copperfern Lane, Northbay', 'at [address]'],
    ['3 Tinsmith Hollow', '[address]'],
    ['9 Pilot Light Square, Northbay', '[address]'],
    ['7b Unlisted Way, Northbay', '[address]'],
    ['Bearer abc.def-123', '[token]'],
    [`token ${JWT} end`, 'token [token] end'],
    [`key ${'0123456789abcdef'.repeat(2)}`, 'key [token]'],
    [`key ${'aZ9_-'.repeat(8)}`, 'key [token]'],
  ])('masks %s', (input, masked) => {
    expect(mask(input)).toBe(masked);
    expect(mask(mask(input))).toBe(masked);
    expect(masked.length).toBeLessThanOrEqual(input.length + 8);
  });

  it.each([
    'GET /jobs/:id/slots limit=3 after',
    '200 FW-1014 ASSIGNED',
    'slots for FW-1014 (PLUMBING, 45 min)',
    '13:35 UTC, 3 min drive (estimated)',
    'book HL-2005 10:00 UTC',
    '200 20 of 26',
    '409 Conflict',
    '1 applied, last 20261224091113_init',
    '2 companies, 11 technicians, 26 jobs',
    'job.status_changed FW-1003 CANCELLED',
    '2026-12-24T10:00:00.000Z',
  ])('keeps %s', (text) => {
    expect(mask(text)).toBe(text);
  });
});
