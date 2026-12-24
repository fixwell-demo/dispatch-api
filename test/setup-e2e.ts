process.env['DATABASE_URL'] ??=
  'postgresql://dispatch:local-dev-only@127.0.0.1:5442/dispatch_test';
process.env['NODE_ENV'] = 'test';
// Empty means the default, and keeps a developer's .env file out of the tests.
// test/helpers/tokens.ts sets the public key.
process.env['JWT_ISSUER'] = '';
process.env['JWT_AUDIENCE'] = '';
// Out of the way of the other tests; the throttling tests set their own.
process.env['RATE_LIMIT_PER_MINUTE'] = '100000';
process.env['RATE_LIMIT_WRITES_PER_MINUTE'] = '100000';
process.env['TRUST_PROXY_HOPS'] = '';
// The tracking and demo token tests turn demo tokens on themselves.
process.env['DEMO_TOKENS_ENABLED'] = '';
process.env['DEMO_COMPANIES'] = '';
process.env['WS_MAX_CONNECTIONS_PER_IP'] = '';
// Off, so that nothing moves under the other tests.
process.env['SIMULATOR_ENABLED'] = '';
process.env['SIMULATOR_SPEED'] = '';
process.env['SIMULATOR_TICK_MS'] = '';
// The deterministic estimate: no test calls a routing server.
process.env['ROUTING_PROVIDER'] = '';
process.env['ROUTING_API_URL'] = '';
// Both directions of the events off; the events tests turn them on themselves.
process.env['INBOUND_HMAC_SECRET'] = '';
process.env['OUTBOUND_HMAC_SECRET'] = '';
process.env['OPS_APP_WEBHOOK_URL'] = '';
