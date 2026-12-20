import env from '../config/env.js';

// A short in-process cache of signed-in users, keyed by the token's SHA-256.
// It saves the session lookup (one database statement) when the same token
// comes back within a few seconds, which is common for doctors and hospital
// staff working a queue on a warm Lambda instance.
//
// The cost is staleness on OTHER instances, for at most `ttlMs`: a session
// signed out, reset or deactivated elsewhere still works there until its entry
// expires. The instance that handles sign-out, password reset or deactivation
// forgets the entries itself. Accounts awaiting approval are never cached (see
// authMiddleware), so an approval takes effect on the next request.

let ttlMs = env.auth.sessionCacheSeconds * 1000;
let maxEntries = 5000;
const entries = new Map(); // tokenHash -> { sessionId, user, expiresAt, until }

export const sessionCache = {
  get(tokenHash) {
    if (!ttlMs) return null;
    const entry = entries.get(tokenHash);
    if (!entry) return null;
    const now = Date.now();
    if (now >= entry.until || now >= entry.expiresAt.getTime()) {
      entries.delete(tokenHash);
      return null;
    }
    return { sessionId: entry.sessionId, user: entry.user };
  },

  set(tokenHash, { sessionId, user, expiresAt }) {
    if (!ttlMs) return;
    entries.delete(tokenHash); // re-insert at the end: Map order is insertion order
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
    entries.set(tokenHash, { sessionId, user, expiresAt, until: Date.now() + ttlMs });
  },

  forgetSession(sessionId) {
    for (const [key, entry] of entries) if (entry.sessionId === sessionId) entries.delete(key);
  },

  forgetUser(userId) {
    for (const [key, entry] of entries) if (entry.user.id === userId) entries.delete(key);
  },

  clear() {
    entries.clear();
  },

  get size() {
    return entries.size;
  },

  /** For tests: change the lifetime (0 turns the cache off) and capacity. */
  configure({ ttlSeconds, max } = {}) {
    if (ttlSeconds !== undefined) ttlMs = ttlSeconds * 1000;
    if (max !== undefined) maxEntries = max;
    entries.clear();
  },
};
