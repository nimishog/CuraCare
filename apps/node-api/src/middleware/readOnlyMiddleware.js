import { systemPrisma as prisma } from '../config/prisma.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const READ_ONLY_MESSAGE = 'This is a read-only demo account: changes are turned off.';

/**
 * Refuses changes from read-only accounts (the public demo admin). Must run
 * after authenticate. The flag is read from the database on each change, so
 * reads cost nothing extra and a flag set in the database applies at once.
 */
export async function rejectReadOnlyWrites(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: { readOnly: true } });
    if (!user || user.readOnly) return res.status(403).json({ success: false, message: READ_ONLY_MESSAGE });
    return next();
  } catch (err) {
    return next(err);
  }
}
