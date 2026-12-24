import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { TrafficLimits } from './traffic-limits.js';

const limits = (hops = 0) => {
  const env: Partial<Env> = {
    WS_MAX_CONNECTIONS_PER_IP: 10,
    WS_MAX_CONNECTIONS: 500,
    TRUST_PROXY_HOPS: hops,
  };
  return new TrafficLimits({
    get: (key: keyof Env) => env[key],
  } as unknown as ConfigService<Env, true>);
};

describe('the address a connection counts against', () => {
  const key = (peer: string | undefined) => limits().address(peer, {});

  it('is the same for all of one IPv6 /64', () => {
    expect(key('2001:db8:1:2::1')).toBe(key('2001:db8:1:2:ffff:ffff:0:9'));
    expect(key('2001:DB8:1:2::1%en0')).toBe(key('2001:db8:1:2::2'));
  });

  it('differs between IPv6 /64 networks', () => {
    expect(key('2001:db8:1:2::1')).not.toBe(key('2001:db8:1:3::1'));
  });

  it('is the whole IPv4 address, mapped into IPv6 or not', () => {
    expect(key('203.0.113.7')).toBe('203.0.113.7');
    expect(key('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(key('203.0.113.8')).not.toBe(key('203.0.113.7'));
  });

  it.each(['unknown', 'not:an:address', '2001:db8::zz', ''])(
    'is %j as it stands',
    (peer) => {
      expect(key(peer)).toBe(peer);
    },
  );

  it('is taken from the forwarded header behind a proxy', () => {
    const at = (address: string) =>
      limits(1).address('10.0.0.1', { 'x-forwarded-for': address });
    expect(at('2001:db8:1:2::1')).toBe(at('2001:db8:1:2::2'));
  });
});
