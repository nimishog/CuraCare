import { systemPrisma as prisma } from '../config/prisma.js';

const START_NUMBER = 100001;
const MAX_ATTEMPTS = 5;

// Returns the next human-readable login ID for a prefix (D_100001, P_100001, A_100001).
// Uses the numeric max rather than a string sort so D_1000000 sorts after D_999999.
async function nextLoginId(prefix) {
  const rows = await prisma.$queryRaw`
    SELECT MAX(CAST(SUBSTRING("loginId" FROM 3) AS INTEGER)) AS max
    FROM "User"
    WHERE "loginId" ~ ${`^${prefix}_[0-9]+$`}
  `;
  const max = rows[0]?.max ? Number(rows[0].max) : 0;
  return `${prefix}_${Math.max(START_NUMBER, max + 1)}`;
}

// Runs `create(loginId)` and retries with a fresh ID when two concurrent
// registrations race for the same one (unique violation on loginId).
export async function createWithLoginId(prefix, create) {
  for (let attempt = 1; ; attempt++) {
    const loginId = await nextLoginId(prefix);
    try {
      return await create(loginId);
    } catch (err) {
      const isLoginIdClash = err?.code === 'P2002' && attempt < MAX_ATTEMPTS;
      if (!isLoginIdClash) throw err;
    }
  }
}
