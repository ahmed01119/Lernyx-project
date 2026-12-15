import { fileURLToPath } from 'node:url';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { Pool } from 'pg';
import { SecretBox } from '../common/crypto/secret-box.js';
import { loadLocalEnvFile, parseEnv } from '../config/env.js';
import { createDatabase, type Database } from '../database/database.service.js';
import { generateTotpSecret, totpUri } from '../modules/identity/domain/totp.js';
import { IdentityRepository } from '../modules/identity/infrastructure/identity.repository.js';
import { users } from '../modules/identity/infrastructure/identity.schema.js';

/**
 * Makes an existing account (verified email) a Super Admin and gives it a new TOTP key.
 * Running it again for the same email replaces the key (lost phone). Command line only (D64):
 * no API endpoint can grant admin rights.
 */
export async function createPlatformAdmin(
  db: Database,
  email: string,
  encryptionKey: string,
): Promise<{ userId: string; secret: string; uri: string }> {
  const normalized = email.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.email, normalized), isNotNull(users.emailVerifiedAt), isNull(users.deletedAt)),
      );
    if (!user) {
      throw new Error(
        `No account with the verified email ${normalized}. Sign up first, then retry.`,
      );
    }
    const secret = generateTotpSecret();
    await new IdentityRepository().upsertPlatformAdmin(
      tx,
      user.id,
      new SecretBox(encryptionKey).encrypt(secret),
    );
    return { userId: user.id, secret, uri: totpUri(secret, normalized) };
  });
}

// Entry point: `pnpm admin:create <email>`.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadLocalEnvFile();
  const email = process.argv[2];
  if (!email || !email.includes('@')) {
    console.error('Usage: pnpm admin:create <email of an existing, verified account>');
    process.exit(1);
  }
  const env = parseEnv(process.env);
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 });
  createPlatformAdmin(createDatabase(pool), email, env.DATA_ENCRYPTION_KEY)
    .then(({ secret, uri }) => {
      console.log(`\n${email} is now a Super Admin.\n`);
      console.log('Add this key to an authenticator app (Google Authenticator, Microsoft');
      console.log('Authenticator, 1Password, ...): "Enter a setup key", type: time-based.\n');
      console.log(`  Key: ${secret}\n`);
      console.log('Or turn this link into a QR code and scan it:\n');
      console.log(`  ${uri}\n`);
      console.log(
        'Keep the key private. It is not shown again; run this command again to replace it.',
      );
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => void pool.end());
}
