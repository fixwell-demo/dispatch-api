import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CompanyGuard } from './company.guard.js';
import { TokenVerifier } from './token-verifier.js';

@Module({
  providers: [TokenVerifier, { provide: APP_GUARD, useClass: CompanyGuard }],
})
export class AuthModule {}
