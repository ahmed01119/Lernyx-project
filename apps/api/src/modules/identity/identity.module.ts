import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { AdminModule } from '../admin/admin.module.js';
import { AccountDirectory } from './application/account-directory.js';
import { AdminAccountsService } from './application/admin-accounts.service.js';
import { AdminAuthService } from './application/admin-auth.service.js';
import { AdminAccountsController } from './interface/admin-accounts.controller.js';
import { AdminGuard } from './interface/admin.guard.js';
import { AdminSessionController } from './interface/admin-session.controller.js';
import { AuthService } from './application/auth.service.js';
import { OTP_SENDER } from './application/otp-sender.port.js';
import { IdentityRepository } from './infrastructure/identity.repository.js';
import { RoutingOtpSender } from './infrastructure/otp/routing-otp.sender.js';
import { PasswordHasher } from './infrastructure/password-hasher.js';
import { TokenService } from './infrastructure/token.service.js';
import { AuthController } from './interface/auth.controller.js';
import { AuthGuard } from './interface/auth.guard.js';
import { MeController } from './interface/me.controller.js';

// Identity module (section 7.1): users, OTP, devices, sessions.
@Module({
  imports: [AdminModule],
  controllers: [AuthController, MeController, AdminSessionController, AdminAccountsController],
  providers: [
    AuthService,
    AccountDirectory,
    AdminAccountsService,
    AdminAuthService,
    AdminGuard,
    IdentityRepository,
    PasswordHasher,
    TokenService,
    { provide: OTP_SENDER, inject: [ENV], useFactory: (env: Env) => RoutingOtpSender.fromEnv(env) },
    // Every endpoint requires an access token unless marked @Public().
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, TokenService, AccountDirectory, AdminAuthService, AdminGuard],
})
export class IdentityModule {}
