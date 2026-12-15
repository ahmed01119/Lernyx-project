import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import {
  type AuthResult,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  type OtpChallenge,
  refreshRequestSchema,
  registerRequestSchema,
  resendOtpRequestSchema,
  resetPasswordRequestSchema,
  verifyOtpRequestSchema,
} from '@edu/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { AppError } from '../../../common/errors/app-error.js';
import { Public } from '../../../common/auth/public.decorator.js';
import { AuthService, type AuthOutcome, type IssuedSession } from '../application/auth.service.js';
import { clearAuthCookies, readRefreshToken, setAuthCookies } from './auth-cookies.js';

type Out<S extends z.ZodType> = z.output<S>;

/** Authentication endpoints (section 10.1). All public; rate limited inside the service. */
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('register')
  async register(@Body({ schema: registerRequestSchema }) body: Out<typeof registerRequestSchema>) {
    return { data: await this.auth.register(body).then((o) => this.toResult(o)) };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body({ schema: loginRequestSchema }) body: Out<typeof loginRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outcome = await this.auth.login(body);
    return { data: this.toResult(outcome, res, body.device.platform !== 'WEB') };
  }

  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body({ schema: verifyOtpRequestSchema }) body: Out<typeof verifyOtpRequestSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.verifyOtp(body);
    return { data: this.authenticated(session, res, body.device.platform !== 'WEB') };
  }

  @Post('otp/resend')
  @HttpCode(HttpStatus.OK)
  async resendOtp(
    @Body({ schema: resendOtpRequestSchema }) body: Out<typeof resendOtpRequestSchema>,
  ): Promise<{ data: OtpChallenge }> {
    return { data: await this.auth.resendOtp(body.verificationId) };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body({ schema: refreshRequestSchema }) body: Out<typeof refreshRequestSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, fromCookie } = readRefreshToken(req, body.refreshToken);
    if (!token) throw new AppError('AUTH_SESSION_EXPIRED', HttpStatus.UNAUTHORIZED);
    try {
      const session = await this.auth.refresh(token);
      return { data: this.authenticated(session, res, !fromCookie) };
    } catch (error) {
      // A dead session must not leave a cookie the web app keeps retrying with.
      if (fromCookie && error instanceof AppError && error.code !== 'AUTH_REFRESH_STALE') {
        clearAuthCookies(res, this.env.COOKIE_SECURE);
      }
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body({ schema: refreshRequestSchema }) body: Out<typeof refreshRequestSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { token } = readRefreshToken(req, body.refreshToken);
    await this.auth.logout(token);
    clearAuthCookies(res, this.env.COOKIE_SECURE);
  }

  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body({ schema: forgotPasswordRequestSchema }) body: Out<typeof forgotPasswordRequestSchema>,
  ): Promise<{ data: OtpChallenge }> {
    return { data: await this.auth.forgotPassword(body.identifier) };
  }

  @Post('password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @Body({ schema: resetPasswordRequestSchema }) body: Out<typeof resetPasswordRequestSchema>,
  ): Promise<void> {
    await this.auth.resetPassword(body);
  }

  private toResult(outcome: AuthOutcome, res?: Response, tokenInBody = false): AuthResult {
    if (outcome.status === 'OTP_REQUIRED') return outcome;
    return this.authenticated(outcome.session, res!, tokenInBody);
  }

  /** Web: refresh token as httpOnly cookie. Mobile: in the body, for the OS secure storage. */
  private authenticated(session: IssuedSession, res: Response, tokenInBody: boolean): AuthResult {
    if (!tokenInBody) {
      setAuthCookies(
        res,
        session.refreshToken,
        session.refreshTokenExpiresAt,
        this.env.COOKIE_SECURE,
      );
    }
    return {
      status: 'AUTHENTICATED',
      accessToken: session.accessToken,
      accessTokenExpiresAt: session.accessTokenExpiresAt.toISOString(),
      ...(tokenInBody ? { refreshToken: session.refreshToken } : {}),
      user: session.user,
    };
  }
}
