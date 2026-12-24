import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { CachedRoutingProvider } from './cached-routing.provider.js';
import { FakeRoutingProvider } from './fake-routing.provider.js';
import { OsrmRoutingProvider } from './osrm-routing.provider.js';
import { ROUTING_PROVIDER } from './routing-provider.js';

export function createRoutingProvider(
  name: Env['ROUTING_PROVIDER'],
  url: string | undefined,
  fetchImpl?: typeof fetch,
): CachedRoutingProvider {
  const fake = new FakeRoutingProvider();
  if (name === 'fake') return new CachedRoutingProvider(fake, fake);
  if (!url) throw new Error('ROUTING_API_URL is required');
  return new CachedRoutingProvider(
    new OsrmRoutingProvider(url, fetchImpl),
    fake,
  );
}

@Global()
@Module({
  providers: [
    {
      provide: ROUTING_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createRoutingProvider(
          config.get('ROUTING_PROVIDER', { infer: true }),
          config.get('ROUTING_API_URL', { infer: true }),
        ),
    },
  ],
  exports: [ROUTING_PROVIDER],
})
export class RoutingModule {}
