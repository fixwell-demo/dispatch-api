import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CompanyGuard } from './company.guard.js';

@Module({
  providers: [{ provide: APP_GUARD, useClass: CompanyGuard }],
})
export class AuthModule {}
