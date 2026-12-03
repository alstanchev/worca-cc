// src/core/automation-identity.mjs — who Worca itself is on a GitHub repository, for Git event automations
// (docs/git-automations.md "Comments and debounce"). A comment written by any of these identities is Worca's own and
// never starts a run; a comment carrying Worca's marker starts one only when this set is COMPLETE (every credential
// Worca writes with was resolved), so a reply of Worca's cannot start the next round through an identity the set missed.
//
//   single / split / gh login   the login behind each role's token (`read`, `write`): GET /user with that role
//   App                         `<slug>[bot]` (GET /app with the App's JWT); an installation token has no /user
//
// Resolved per repository (a role's credential may differ per repository) and cached: a complete answer for an hour, an
// incomplete one for five minutes, so a lookup that failed is tried again soon and never taken as complete meanwhile.

export const OWN_IDENTITY_TTL_MS = 3_600_000;
export const OWN_IDENTITY_RETRY_MS = 300_000;
const ROLES = Object.freeze(['read', 'write']);

/**
 * A resolver (repo) → { logins, complete }.
 *   mode()               'app' | 'single' | 'split' | 'none' (none: the gh login, the same account for both roles)
 *   userLogin(role, repo) → the login behind that role's credential, or null (throws or null: unresolved)
 *   appLogin()           → the App's `<slug>[bot]` login, or null
 */
export function createOwnIdentityResolver({ mode, userLogin, appLogin, now = Date.now, ttlMs = OWN_IDENTITY_TTL_MS, retryMs = OWN_IDENTITY_RETRY_MS } = {}) {
  const cache = new Map();
  const safe = async (fn) => { try { const v = await fn(); return typeof v === 'string' && v.trim() ? v.trim() : null; } catch { return null; } };
  return async function resolve(repo) {
    const key = `${(() => { try { return mode(); } catch { return 'none'; } })()}|${String(repo || '').toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && now() < hit.until) return hit.value;
    const m = key.split('|')[0];
    const logins = new Set(); let complete = true;
    if (m === 'app') {
      const l = await safe(() => appLogin?.());
      if (l) logins.add(l); else complete = false;
    } else {
      for (const role of ROLES) {
        const l = await safe(() => userLogin?.(role, repo));
        if (l) logins.add(l); else complete = false;
      }
    }
    const value = { logins: [...logins], complete: complete && logins.size > 0 };
    cache.set(key, { value, until: now() + (value.complete ? ttlMs : retryMs) });
    return value;
  };
}
