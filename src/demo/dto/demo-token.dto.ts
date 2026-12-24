import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { COMPANY_SLUG } from '../../auth/company-slug.js';

export class DemoTokenDto {
  @ApiProperty({
    example: 'fixwell',
    description: 'Slug of one of the demo companies',
  })
  @Matches(COMPANY_SLUG)
  company!: string;
}

export class DemoTokenResponseDto {
  @ApiProperty({ description: 'Read-only access token (ES256 JWT)' })
  token!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty()
  company!: string;
}
