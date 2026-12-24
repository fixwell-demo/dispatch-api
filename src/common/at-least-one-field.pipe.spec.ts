import { BadRequestException } from '@nestjs/common';
import { IsString, ValidateIf } from 'class-validator';
import { AtLeastOneFieldPipe } from './at-least-one-field.pipe.js';

class Update {
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  title?: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  note?: string;
}

describe('AtLeastOneFieldPipe', () => {
  const run = (value: unknown) =>
    new AtLeastOneFieldPipe().transform(value, {
      type: 'body',
      metatype: Update,
    });

  it('passes an update with any field', () => {
    const dto = Object.assign(new Update(), { note: '' });
    expect(run(dto)).toBe(dto);
  });

  it.each([new Update(), {}, undefined])(
    'names the DTO’s fields when none is sent: %j',
    (value) => {
      expect(() => run(value)).toThrow(
        new BadRequestException('Send at least one of: title, note'),
      );
    },
  );
});
