import { jest } from '@jest/globals';
import { createRoutingProvider } from './routing.module.js';
import { osrmFetch, point } from '../../test/helpers/routing.js';

describe('createRoutingProvider', () => {
  it('estimates by default, without any call', async () => {
    const fetch = jest.fn<typeof globalThis.fetch>();
    const provider = createRoutingProvider('fake', undefined, fetch);
    await expect(provider.route(point(1), point(2))).resolves.toMatchObject({
      estimated: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks the configured OSRM server', async () => {
    const server = osrmFetch();
    const provider = createRoutingProvider(
      'osrm',
      'http://osrm.test',
      server.fetch,
    );
    await expect(provider.route(point(1), point(2))).resolves.toMatchObject({
      estimated: false,
    });
    expect(server.calls()).toBe(1);
  });

  it('refuses osrm without an address', () => {
    expect(() => createRoutingProvider('osrm', undefined)).toThrow(
      'ROUTING_API_URL',
    );
  });
});
