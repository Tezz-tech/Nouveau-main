import { create } from 'zustand';
import { post, refreshSession, setAccessToken } from '../lib/api.js';

/** Who is signed in. `status` is 'loading' until the first refresh attempt finishes. */
export const useAuth = create((set) => ({
  user: null,
  status: 'loading',

  /** Restore the session from the refresh cookie (called once on app start). */
  async init() {
    const user = await refreshSession();
    set({ user, status: user ? 'in' : 'out' });
  },
  async login(body) {
    const d = await post('/auth/login', body);
    setAccessToken(d.accessToken);
    set({ user: d.user, status: 'in' });
  },
  async register(body) {
    const d = await post('/auth/register', body);
    setAccessToken(d.accessToken);
    set({ user: d.user, status: 'in' });
  },
  async logout() {
    await post('/auth/logout').catch(() => {});
    setAccessToken(null);
    set({ user: null, status: 'out' });
  },
}));
