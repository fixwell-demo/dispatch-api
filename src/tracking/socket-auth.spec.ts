import { clientAddress, isAllowedOrigin } from './socket-auth.js';

describe('clientAddress', () => {
  const peer = '10.0.0.1';

  it.each([
    [undefined, 0, peer],
    ['203.0.113.1', 0, peer],
    [undefined, 1, peer],
    ['203.0.113.1', 1, '203.0.113.1'],
    // Only the entry the proxy appended is believed.
    ['198.51.100.9, 203.0.113.1', 1, '203.0.113.1'],
    ['198.51.100.9,203.0.113.1 ', 1, '203.0.113.1'],
    ['', 1, peer],
    ['198.51.100.9, 203.0.113.1', 2, '198.51.100.9'],
    ['203.0.113.1', 3, '203.0.113.1'],
  ])('reads %j with %i hops as %s', (header, hops, expected) => {
    expect(clientAddress(peer, header, hops)).toBe(expected);
  });

  it('copes with a peer that is already gone', () => {
    expect(clientAddress(undefined, undefined, 0)).toBe('unknown');
  });
});

describe('isAllowedOrigin', () => {
  const request = {
    host: 'api.example.com',
    encrypted: false,
    forwardedProto: undefined,
    trustProxy: false,
  };
  const allow = ['https://app.example.com'];

  it.each([
    [undefined, {}, true],
    ['http://api.example.com', {}, true],
    ['https://app.example.com', {}, true],
    ['https://evil.example', {}, false],
    ['null', {}, false],
    ['', {}, false],
    ['http://api.example.com.evil.example', {}, false],
    ['http://api.example.com:8080', {}, false],
    // The scheme counts too.
    ['https://api.example.com', {}, false],
    ['https://api.example.com', { encrypted: true }, true],
    ['http://api.example.com', { host: 'api.example.com:80' }, true],
    ['https://api.example.com', { forwardedProto: 'https' }, false],
    [
      'https://api.example.com',
      { forwardedProto: 'https', trustProxy: true },
      true,
    ],
    [
      'https://api.example.com',
      { forwardedProto: 'https, http', trustProxy: true },
      false,
    ],
    ['http://api.example.com', { host: undefined }, false],
  ])('takes %j with %j: %s', (origin, changes, expected) => {
    expect(isAllowedOrigin(origin, { ...request, ...changes }, allow)).toBe(
      expected,
    );
  });
});
