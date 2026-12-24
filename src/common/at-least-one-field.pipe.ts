import {
  type ArgumentMetadata,
  BadRequestException,
  type PipeTransform,
} from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';

/**
 * For an update body whose fields are all optional: `@Body(AtLeastOneFieldPipe)`.
 * The field names are the DTO properties that have validation rules.
 */
export class AtLeastOneFieldPipe implements PipeTransform {
  transform(value: unknown, { metatype }: ArgumentMetadata): unknown {
    if (!metatype) return value;
    const rules = getMetadataStorage().getTargetValidationMetadatas(
      metatype,
      '',
      false,
      false,
    );
    const fields = [...new Set(rules.map((rule) => rule.propertyName))];
    const sent = (value ?? {}) as Record<string, unknown>;
    if (fields.every((field) => sent[field] === undefined)) {
      throw new BadRequestException(
        `Send at least one of: ${fields.join(', ')}`,
      );
    }
    return value;
  }
}
