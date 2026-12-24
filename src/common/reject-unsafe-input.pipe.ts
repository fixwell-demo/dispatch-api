import {
  type ArgumentMetadata,
  BadRequestException,
  type PipeTransform,
} from '@nestjs/common';

// ValidationPipe never reports these as unknown: class-transformer skips some,
// and the whitelist check finds the others on every object.
const RESERVED_KEYS = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'prototype',
]);

// class-transformer and class-validator recurse, so a few thousand levels
// overflow the stack and answer 500. No DTO comes near this.
const MAX_DEPTH = 10;

// A loop, not recursion: the depth is the client's choice.
function findProblem(value: unknown): string | undefined {
  const pending: [unknown, number][] = [[value, 1]];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [item, depth] = next;
    if (typeof item !== 'object' || item === null) continue;
    if (depth > MAX_DEPTH) return 'The input is nested too deeply';
    for (const [key, child] of Object.entries(item)) {
      if (RESERVED_KEYS.has(key)) return `Reserved property: ${key}`;
      pending.push([child, depth + 1]);
    }
  }
  return undefined;
}

/** What ValidationPipe lets through in a body or query. Runs before it. */
export class RejectUnsafeInputPipe implements PipeTransform {
  transform(value: unknown, { type }: ArgumentMetadata): unknown {
    if (type !== 'body' && type !== 'query') return value;
    // It finds no rules on an array itself. No route takes one.
    if (type === 'body' && Array.isArray(value)) {
      throw new BadRequestException('The body must be a JSON object');
    }
    const problem = findProblem(value);
    if (problem) throw new BadRequestException(problem);
    return value;
  }
}
