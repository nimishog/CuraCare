// Creates (or promotes) an ADMIN account.
// Usage: npm run create-admin -- <email> <password>
import admin from '../src/config/firebase.js';
import { systemPrisma as prisma, basePrisma } from '../src/config/prisma.js';
import { createWithLoginId } from '../src/utils/idGenerator.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run create-admin -- <email> <password>');
  process.exit(1);
}

async function main() {
  let fbUser;
  try {
    fbUser = await admin.auth().getUserByEmail(email);
  } catch {
    fbUser = await admin.auth().createUser({ email, password, emailVerified: true });
  }

  const existing = await prisma.user.findUnique({ where: { firebaseUid: fbUser.uid } });
  if (existing) {
    if (existing.role !== 'ADMIN') {
      console.error(`${email} already belongs to a ${existing.role} account; use a different email.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Admin already exists: ${existing.loginId}`);
    return;
  }

  const user = await createWithLoginId('A', (loginId) =>
    prisma.user.create({ data: { firebaseUid: fbUser.uid, loginId, role: 'ADMIN', emailVerified: true } }),
  );
  console.log(`Created admin ${user.loginId} (${email})`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => basePrisma.$disconnect());
