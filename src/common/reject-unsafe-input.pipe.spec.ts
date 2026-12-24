import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { RejectUnsafeInputPipe } from './reject-unsafe-input.pipe.js';

describe('RejectUnsafeInputPipe', () => {
  const run = (value: unknown, type: ArgumentMetadata['type'] = 'body') =>
    new RejectUnsafeInputPipe().transform(value, { type });

  it.each([
    '{"constructor":1}',
    '{"__proto__":{}}',
    '{"name":{"constructor":"x"}}',
    '{"trades":[{"__proto__":1}]}',
  ])('rejects %s in a body or a query', (json) => {
    const value: unknown = JSON.parse(json);
    expect(() => run(value)).toThrow(BadRequestException);
    expect(() => run(value, 'query')).toThrow(BadRequestException);
  });

  // The whitelist check looks names up on an object, so it takes these for
  // known properties and drops them without a word.
  it.each([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])(
    'rejects the key %s at any depth',
    (key) => {
      const value: unknown = JSON.parse(`{"a":{${JSON.stringify(key)}:1}}`);
      expect(() => run(value)).toThrow(`Reserved property: ${key}`);
      expect(() => run(value, 'query')).toThrow(BadRequestException);
    },
  );

  it('rejects an array body', () => {
    expect(() => run([])).toThrow(BadRequestException);
  });

  it('rejects very deep nesting', () => {
    const deep: unknown = JSON.parse(
      `${'['.repeat(40000)}${']'.repeat(40000)}`,
    );
    expect(() => run({ deep })).toThrow(BadRequestException);
  });

  it.each([{ name: 'constructor' }, { trades: ['PLUMBING'] }, undefined])(
    'passes %j',
    (value) => {
      expect(run(value)).toBe(value);
    },
  );

  it('leaves other parameters alone', () => {
    expect(run('constructor', 'param')).toBe('constructor');
  });
});
