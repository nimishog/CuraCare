// Creates a platform ADMIN account, or sets a new password for an existing one.
// Usage: npm run create-admin -- <email> <password>
import { systemPrisma as prisma, basePrisma } from '../src/config/prisma.js';
import { revokeAllSessions } from '../src/services/sessionService.js';
import { createWithLoginId } from '../src/utils/idGenerator.js';
import { hashPassword } from '../src/utils/password.js';

const [rawEmail, password] = process.argv.slice(2);
if (!rawEmail || !password) {
  console.error('Usage: npm run create-admin -- <email> <password>');
  process.exit(1);
}
const email = rawEmail.trim().toLowerCase();
if (password.length < 8 || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
  console.error('The password needs at least 8 characters, an uppercase letter and a number.');
  process.exit(1);
}

async function main() {
  const passwordHash = await hashPassword(password);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== 'ADMIN') {
      console.error(`${email} already belongs to a ${existing.role} account; use a different email.`);
      process.exitCode = 1;
      return;
    }
    await prisma.user.update({ where: { id: existing.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
    await revokeAllSessions(existing.id);
    console.log(`Admin ${existing.loginId} (${email}): password updated, existing sessions signed out`);
    return;
  }

  const user = await createWithLoginId('A', (loginId) =>
    prisma.user.create({ data: { loginId, role: 'ADMIN', email, passwordHash, emailVerified: true } }),
  );
  console.log(`Created admin ${user.loginId} (${email})`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
