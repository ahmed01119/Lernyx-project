import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';

/** The file at the repository root that lists the latest codes, newest first (gitignored). */
export const DEV_OTP_FILE = 'dev-otp-codes.txt';
const KEEP = 30;

/** The repository root: the nearest folder up from `start` holding pnpm-workspace.yaml. */
function repoRoot(start: string): string | null {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Development only: prints the code to the API log instead of sending it, and writes it at the
 * top of `dev-otp-codes.txt` at the repository root, so a developer finds it without the log.
 * Refused in production by config validation (codes must never reach production logs, 14.2).
 * Test runs write no file.
 */
export class ConsoleOtpSender implements OtpSender {
  private readonly logger = new Logger('DevOtp');
  private readonly file = process.env.VITEST
    ? null
    : ((root) => (root ? join(root, DEV_OTP_FILE) : null))(repoRoot(process.cwd()));

  send(message: OtpMessage): Promise<void> {
    const where = message.brand ? ` on ${message.brand}` : '';
    this.logger.warn(
      `OTP for ${message.destination}${where} via ${message.channel}: ${message.code}`,
    );
    if (this.file) this.write(message);
    return Promise.resolve();
  }

  private write(message: OtpMessage): void {
    const line = `${message.code}  ${message.destination}  (${message.channel}${message.brand ? `, ${message.brand}` : ''}, ${new Date().toLocaleString('en-GB')})`;
    try {
      const old = existsSync(this.file!) ? readFileSync(this.file!, 'utf8').split(/\r?\n/) : [];
      const kept = old.filter((l) => l && !l.startsWith('#')).slice(0, KEEP - 1);
      const head = '# Development sign-up and sign-in codes, newest first. Not used in production.';
      writeFileSync(this.file!, [head, line, ...kept].join('\n') + '\n');
    } catch (e) {
      this.logger.warn(`Could not write ${DEV_OTP_FILE}: ${String(e)}`);
    }
  }
}
