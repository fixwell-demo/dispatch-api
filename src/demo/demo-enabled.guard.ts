import {
  type CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DemoTokenService } from './demo-token.service.js';

/** A guard, so that 404 comes before the body is looked at. */
@Injectable()
export class DemoEnabledGuard implements CanActivate {
  constructor(private readonly demo: DemoTokenService) {}

  canActivate(): boolean {
    if (!this.demo.enabled) throw new NotFoundException();
    return true;
  }
}
