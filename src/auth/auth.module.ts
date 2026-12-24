import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DemoModule } from '../demo/demo.module.js';
import { CompanyGuard } from './company.guard.js';
import { TokenVerifier } from './token-verifier.js';

@Module({
  imports: [DemoModule],
  providers: [TokenVerifier, { provide: APP_GUARD, useClass: CompanyGuard }],
  exports: [TokenVerifier],
})
export class AuthModule {}
