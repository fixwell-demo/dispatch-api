import { SetMetadata } from '@nestjs/common';

/** Name of the limit on handing out demo tokens. */
export const DEMO_TOKENS = 'demo-tokens';
export const DEMO_TOKENS_PER_MINUTE = 10;
export const DEMO_TOKEN_LIMIT_KEY = 'rateLimitDemoTokens';

/** Puts the route under the demo token limit, on top of the others. */
export const LimitDemoTokens = () => SetMetadata(DEMO_TOKEN_LIMIT_KEY, true);
