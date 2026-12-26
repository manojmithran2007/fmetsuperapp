/**
 * COLLEGE BUS MANAGEMENT PLATFORM - AUTHENTICATION SERVICE
 * Authoritative backend-first session management with token expiry detection,
 * single-flight refresh rotation, and clean logout lifecycle.
 */

const Auth = {
  client: null,
  cachedSession: null,
  cachedProfile: null,
  _refreshPromise: null,

  /**
   * Initialize Supabase Auth client if credentials and CDN library are available
   */
  init(force = false) {
    if (this.client && !force) return this.client;

    if (window.supabase && window.APP_CONFIG && window.APP_CONFIG.isConfigured()) {
      try {
        this.client = window.supabase.createClient(
          window.APP_CONFIG.SUPABASE_URL,
          window.APP_CONFIG.SUPABASE_ANON_KEY,
          {
            auth: {
              persistSession: true,
              autoRefreshToken: true,
              detectSessionInUrl: true
            }
          }
        );
      } catch (err) {
        console.error('Failed to initialize Supabase client:', err);
      }
    }
    return this.client;
  },

  /**
   * Decode JWT expiration claim locally (without trusting signature) to detect stale tokens.
   */
  isTokenExpired(token, skewSeconds = 30) {
    if (!token || typeof token !== 'string') return true;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      const payload = JSON.parse(atob(padded));
      if (!payload || typeof payload.exp !== 'number') return false;
      return Date.now() >= (payload.exp - skewSeconds) * 1000;
    } catch (e) {
      return true;
    }
  },

  /**
   * Persist session tokens and cached profile consistently.
   */
  _storeSession(session, profile = null) {
    this.cachedSession = session || null;
    if (profile) {
      this.cachedProfile = profile;
    }
    try {
      if (session?.access_token) {
        localStorage.setItem('app_access_token', session.access_token);
      }
      if (session?.refresh_token) {
        localStorage.setItem('app_refresh_token', session.refresh_token);
      }
      if (profile) {
        localStorage.setItem('app_cached_profile', JSON.stringify(profile));
      }
    } catch (e) {}
  },

  /**
   * Return stored refresh token if available
   */
  getRefreshToken() {
    if (this.cachedSession?.refresh_token) {
      return this.cachedSession.refresh_token;
    }
    try {
      const stored = localStorage.getItem('app_refresh_token');
      if (stored) return stored;
    } catch (e) {}

    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
          const parsed = JSON.parse(localStorage.getItem(key));
          if (parsed?.refresh_token) {
            return parsed.refresh_token;
          }
        }
      }
    } catch (e) {}

    return null;
  },

  /**
   * Return active access token if available
   */
  getAccessToken() {
    if (this.cachedSession?.access_token) {
      return this.cachedSession.access_token;
    }

    try {
      const explicitToken = localStorage.getItem('app_access_token');
      if (explicitToken) return explicitToken;
    } catch (e) {}

    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
          try {
            const parsed = JSON.parse(localStorage.getItem(key));
            if (parsed?.access_token) {
              return parsed.access_token;
            }
          } catch (e) {}
        }
      }
    } catch (e) {}

    return null;
  },

  /**
   * Refresh the current session via backend /api/auth/refresh (single-flight deduplicated).
   */
  async refreshSession() {
    if (this._refreshPromise) {
      return this._refreshPromise;
    }

    const refreshToken = this.getRefreshToken();
    if (!refreshToken) {
      this.clearSession();
      return null;
    }

    this._refreshPromise = (async () => {
      try {
        const res = await fetch(`${window.APP_CONFIG.API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken })
        });

        if (!res.ok) {
          this.clearSession();
          return null;
        }

        const data = await res.json();
        if (!data?.success || !data?.session?.access_token) {
          this.clearSession();
          return null;
        }

        this._storeSession(data.session, data.profile || null);

        if (this.client && data.session.access_token && data.session.refresh_token) {
          try {
            await this.client.auth.setSession({
              access_token: data.session.access_token,
              refresh_token: data.session.refresh_token
            });
          } catch (e) {}
        }

        return data.session;
      } catch (err) {
        console.warn('Session refresh failed:', err);
        return null;
      } finally {
        this._refreshPromise = null;
      }
    })();

    return this._refreshPromise;
  },

  /**
   * Retrieve active session, transparently refreshing if the access token is expired.
   */
  async getSession() {
    if (window.APP_CONFIG && window.APP_CONFIG.syncPromise) {
      await window.APP_CONFIG.syncPromise;
    }
    this.init();

    const currentToken = this.getAccessToken();
    if (currentToken && !this.isTokenExpired(currentToken)) {
      if (!this.cachedSession) {
        this.cachedSession = {
          access_token: currentToken,
          refresh_token: this.getRefreshToken()
        };
      }
      return this.cachedSession;
    }

    // Attempt refresh if token is expired or missing but refresh token exists
    if (this.getRefreshToken()) {
      const refreshed = await this.refreshSession();
      if (refreshed) return refreshed;
    }

    // Check Supabase SDK session as a final check
    if (this.client) {
      try {
        const { data, error } = await this.client.auth.getSession();
        if (!error && data?.session?.access_token && !this.isTokenExpired(data.session.access_token)) {
          this._storeSession(data.session);
          return data.session;
        }
      } catch (err) {
        console.warn('Error reading Supabase session:', err);
      }
    }

    this.cachedSession = null;
    return null;
  },

  /**
   * Authenticate user strictly through backend /api/auth/login so rate limiting,
   * RBAC checks, and login activity tracking are always enforced.
   */
  async login(email, password) {
    if (window.APP_CONFIG && window.APP_CONFIG.syncPromise) {
      await window.APP_CONFIG.syncPromise;
    }
    this.init();

    const cleanEmail = (email || '').trim().toLowerCase();

    try {
      const apiRes = await window.Api.login({ email: cleanEmail, password });
      if (!apiRes || !apiRes.success || !apiRes.session) {
        throw new Error('Authentication failed. Please try again.');
      }

      this._storeSession(apiRes.session, apiRes.profile);

      if (this.client && apiRes.session.access_token && apiRes.session.refresh_token) {
        try {
          await this.client.auth.setSession({
            access_token: apiRes.session.access_token,
            refresh_token: apiRes.session.refresh_token
          });
        } catch (e) {
          console.warn('Could not sync Supabase client session:', e);
        }
      }

      return {
        session: apiRes.session,
        user: apiRes.user,
        profile: apiRes.profile
      };
    } catch (backendErr) {
      const err = new Error(backendErr.data?.error || backendErr.message || 'Invalid email or password. Please try again.');
      err.status = backendErr.status;
      err.approvalStatus = backendErr.data?.approvalStatus;
      throw err;
    }
  },

  /**
   * Clear local session state without navigation
   */
  clearSession() {
    this.cachedSession = null;
    this.cachedProfile = null;
    try {
      localStorage.removeItem('app_access_token');
      localStorage.removeItem('app_refresh_token');
      localStorage.removeItem('app_cached_profile');

      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('sb-') || key.startsWith('app_'))) {
          localStorage.removeItem(key);
        }
      }
      sessionStorage.clear();
      if (window.Pwa && typeof window.Pwa.clearUserCache === 'function') {
        window.Pwa.clearUserCache();
      }
    } catch (e) {
      console.warn('Failed to clear client storage:', e);
    }
  },

  /**
   * Sign out current user cleanly (server-side revocation + client signOut + storage wipe)
   */
  async logout() {
    try {
      if (window.APP_CONFIG && window.APP_CONFIG.syncPromise) {
        await window.APP_CONFIG.syncPromise;
      }
      this.init();

      const token = this.getAccessToken();
      if (token && window.Api && typeof window.Api.logout === 'function') {
        await window.Api.logout().catch(() => {});
      }

      if (this.client) {
        await this.client.auth.signOut().catch((err) => {
          console.warn('Supabase client signOut non-fatal error:', err);
        });
      }
    } catch (err) {
      console.warn('Error during logout:', err);
    } finally {
      this.clearSession();
      window.location.href = 'login.html?reason=logged_out';
    }
  },

  /**
   * Fetch current verified profile from backend
   */
  async getVerifiedProfile() {
    const session = await this.getSession();
    if (!session) return null;

    try {
      const res = await window.Api.getMe();
      this.cachedProfile = res.user;
      return res.user;
    } catch (err) {
      console.warn('Failed to fetch verified profile:', err);
      if (err.status === 401 || err.status === 403) {
        this.clearSession();
      }
      return null;
    }
  }
};

window.Auth = Auth;
