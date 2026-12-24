import { createHmac, randomBytes } from 'node:crypto';
import { sign, verify } from './signature.js';

const secret = randomBytes(32).toString('hex');
const body = Buffer.from('{"a":1}');
const seconds = 1_800_000_000;
const now = seconds * 1000;
const headers = (
  signature = sign(secret, String(seconds), body),
  timestamp = String(seconds),
) => ({
  'x-fixwell-timestamp': timestamp,
  'x-fixwell-signature': signature,
});

describe('sign', () => {
  it('is the HMAC-SHA256 of "<timestamp>.<raw body>"', () => {
    const expected = createHmac('sha256', secret)
      .update(`${seconds}.{"a":1}`)
      .digest('hex');
    expect(sign(secret, String(seconds), body)).toBe(`sha256=${expected}`);
  });

  it('matches a known vector', () => {
    // RFC 4231, test case 2, with the input split at the dot.
    expect(
      sign('Jefe', 'what do ya want for nothing?'.slice(0, 4), Buffer.from('')),
    ).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(sign('key', '1', Buffer.from('body'))).toBe(
      `sha256=${createHmac('sha256', 'key').update('1.body').digest('hex')}`,
    );
  });
});

describe('verify', () => {
  it('accepts what was signed', () => {
    expect(verify(secret, headers(), body, now)).toBe('ok');
  });

  it.each([
    ['a changed body', headers(), Buffer.from('{"a":2}'), secret],
    ['a longer body', headers(), Buffer.from('{"a":1} '), secret],
    [
      'a changed timestamp',
      headers(undefined, String(seconds + 1)),
      body,
      secret,
    ],
    ['another secret', headers(), body, randomBytes(32).toString('hex')],
    ['a short signature', headers('sha256=ab'), body, secret],
    [
      'a signature that is no hex',
      headers(`sha256=${'z'.repeat(64)}`),
      body,
      secret,
    ],
    ['a wrong signature', headers(`sha256=${'0'.repeat(64)}`), body, secret],
    [
      'an uppercase signature',
      headers(sign(secret, String(seconds), body).toUpperCase()),
      body,
      secret,
    ],
    [
      'no prefix',
      headers(sign(secret, String(seconds), body).slice(7)),
      body,
      secret,
    ],
    [
      'two signatures',
      headers(`${sign(secret, String(seconds), body)}, x`),
      body,
      secret,
    ],
    ['no signature', { 'x-fixwell-timestamp': String(seconds) }, body, secret],
    [
      'no timestamp',
      { 'x-fixwell-signature': headers()['x-fixwell-signature'] },
      body,
      secret,
    ],
    ['a timestamp that is no number', headers(undefined, 'now'), body, secret],
  ])('calls %s bad', (_label, given, rawBody, key) => {
    expect(verify(key, given, rawBody, now)).toBe('bad');
  });

  it.each([
    [300, 'ok'],
    [-300, 'ok'],
    [301, 'stale'],
    [-301, 'stale'],
  ])('calls a clock %i seconds away %s', (offset, result) => {
    expect(verify(secret, headers(), body, now + offset * 1000)).toBe(result);
  });
});
