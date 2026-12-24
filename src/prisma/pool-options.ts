// `connectionTimeoutMillis` only bounds getting a connection. This bounds the
// query itself: in the server (statement_timeout) and, for a server that has
// stopped answering, in the client (query_timeout).
const QUERY_TIMEOUT_MS = 5000;

/** Time limits for every PrismaPg pool: the API's and the seed CLI's. */
export const POOL_TIMEOUTS = {
  connectionTimeoutMillis: 3000,
  query_timeout: QUERY_TIMEOUT_MS,
  statement_timeout: QUERY_TIMEOUT_MS,
} as const;
