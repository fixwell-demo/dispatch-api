import { Module } from '@nestjs/common';
import { DemoController } from './demo.controller.js';
import { DemoTokenService } from './demo-token.service.js';

@Module({
  controllers: [DemoController],
  providers: [DemoTokenService],
  exports: [DemoTokenService],
})
export class DemoModule {}
