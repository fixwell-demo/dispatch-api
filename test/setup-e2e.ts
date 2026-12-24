process.env['DATABASE_URL'] ??=
  'postgresql://dispatch:local-dev-only@127.0.0.1:5442/dispatch_test';
process.env['NODE_ENV'] = 'test';
