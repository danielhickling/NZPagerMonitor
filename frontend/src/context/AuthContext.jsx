import { createContext, useContext, useState, useEffect, useCallback } from 'react';

const AuthContext = createContext();
const BASE = import.meta.env.VITE_BACKEND_URL || '';
const GUEST = { username: 'guest', role: 'viewer', isGuest: true };

// ── Session-expiry detection ──────────────────────────────────────────────────
// Dozens of components fetch with the bearer token directly rather than through one
// shared helper, so a 401 is detected here, once, by wrapping fetch: any response that
// is 401 to a request carrying the *current* pm_token means the server no longer accepts
// that session (expired, revoked by a password change, user deleted). It fires
// 'pm_session_expired', which AuthProvider turns into a local logout. Requests carrying
// an older token (in flight across a logout/login) are ignored. useWebSocket fires the
// same event on a 4001 close.
function bearerOf(input, init) {
  const h = init?.headers ?? (input instanceof Request ? input.headers : null);
  if (!h) return null;
  const v = h instanceof Headers ? h.get('Authorization') : (h.Authorization || h.authorization);
  return typeof v === 'string' && v.startsWith('Bearer ') ? v.slice(7) : null;
}
if (typeof window !== 'undefined' && !window.__pmFetchPatched) {
  window.__pmFetchPatched = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await origFetch(input, init);
    if (res.status === 401) {
      const sent = bearerOf(input, init);
      if (sent && sent === localStorage.getItem('pm_token')) {
        window.dispatchEvent(new Event('pm_session_expired'));
      }
    }
    return res;
  };
}

async function isPublicMode() {
  try {
    const r = await fetch(`${BASE}/api/site-settings`);
    if (r.ok) return !!(await r.json()).publicMode;
  } catch (_) {}
  return false;
}

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null);
  const [token, setToken]     = useState(() => localStorage.getItem('pm_token') || null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [isPublic, setIsPublic]     = useState(false);  // public read-only mode
  const [sessionExpired, setSessionExpired] = useState(false); // login page shows a notice

  // Server rejected our token — drop it locally (no /auth/logout call: the session is
  // already gone server-side) and fall back to guest (public mode) or the login screen.
  useEffect(() => {
    const onExpired = async () => {
      if (!localStorage.getItem('pm_token')) return; // already handled by an earlier 401
      localStorage.removeItem('pm_token');
      setToken(null);
      setSessionExpired(true);
      window.dispatchEvent(new Event('pm_token_changed'));
      setUser((await isPublicMode()) ? GUEST : null);
    };
    window.addEventListener('pm_session_expired', onExpired);
    return () => window.removeEventListener('pm_session_expired', onExpired);
  }, []);

  useEffect(() => {
    async function verify() {
      // Check setup needed
      try {
        const r = await fetch(`${BASE}/auth/setup`);
        const d = await r.json();
        if (d.needsSetup) { setNeedsSetup(true); setLoading(false); return; }
      } catch (_) {}

      // Check if public mode is enabled
      let publicMode = false;
      try {
        const r = await fetch(`${BASE}/api/site-settings`);
        if (r.ok) {
          const d = await r.json();
          if (d.publicMode) {
            publicMode = true;
            setIsPublic(true);
            // If no token, auto-enter as guest
            if (!token) {
              setUser(GUEST);
              setLoading(false);
              return;
            }
          }
        }
      } catch (_) {}

      // Validate existing token
      if (!token) { setLoading(false); return; }
      try {
        const r = await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        if (r.ok) { const d = await r.json(); setUser(d); }
        else if (r.status === 401) {
          setToken(null); localStorage.removeItem('pm_token');
          if (publicMode) setUser(GUEST);
        }
        // other HTTP errors or network errors — leave token intact, server may be restarting
      } catch (_) {}
      setLoading(false);
    }
    verify();
  }, []);

  const login = useCallback(async (username, password) => {
    const r = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Login failed');
    localStorage.setItem('pm_token', d.token);
    setToken(d.token);
    setUser({ username: d.username, role: d.role, orgId: d.orgId, orgName: d.orgName, isPlatformAdmin: !!d.isPlatformAdmin, uiLanguage: d.uiLanguage || null });
    setNeedsSetup(false);
    setIsPublic(false);
    setSessionExpired(false);
    // The WS hook may already be sitting in a backoff wait from an earlier,
    // unauthenticated connect attempt — nudge it to retry now instead of on
    // whatever schedule that attempt left it on.
    window.dispatchEvent(new Event('pm_token_changed'));
  }, []);

  const logout = useCallback(async () => {
    // Clear the stored token *before* the request, so a 401 from an already-dead session
    // isn't mistaken for an expiry (the fetch wrapper only reacts to the current token).
    localStorage.removeItem('pm_token');
    try {
      await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    } catch (_) {}
    setToken(null);
    setSessionExpired(false);
    window.dispatchEvent(new Event('pm_token_changed'));

    // If public mode is on, become guest again instead of showing login
    setUser((await isPublicMode()) ? GUEST : null);
  }, [token]);

  const authFetch = useCallback((path, opts = {}) => {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return fetch(`${BASE}${path}`, { ...opts, headers });
  }, [token]);

  // Re-fetch /auth/me — used after something like an org rename, where the session
  // itself is still valid but a display field (orgName) has changed server-side.
  const refreshUser = useCallback(async () => {
    if (!token) return;
    try {
      const r = await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) setUser(await r.json());
    } catch (_) {}
  }, [token]);

  return (
    <AuthContext.Provider value={{ user, token, loading, needsSetup, isPublic, sessionExpired, login, logout, authFetch, setNeedsSetup, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
