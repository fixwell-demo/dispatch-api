/** What a token may do, as named in its `scope` claim. */
export const SCOPES = {
  read: 'dispatch:read',
  write: 'dispatch:write',
} as const;
