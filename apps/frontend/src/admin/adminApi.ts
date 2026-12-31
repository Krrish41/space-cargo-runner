import type {
  AdminAnalytics,
  AdminUserRow,
  AdminSessionRow,
  AdminClaimRow,
  AdminConfig,
  AdminWithdrawals,
} from 'shared';

import { ANSWER_TIMEOUT_MS, BACKEND_URL } from '../lib/config';
import { storage } from '../lib/storage';

const TOKEN_KEY = 'scr_admin_token';

export const adminToken = {
  get: () => storage.get(TOKEN_KEY),
  set: (token: string) => storage.set(TOKEN_KEY, token),
  clear: () => storage.remove(TOKEN_KEY),
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = adminToken.get();
  const response = await fetch(`${BACKEND_URL}/api/admin${path}`, {
    ...options,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  }).catch(() => {
    throw new Error("Can't reach the server. If it was asleep, it can take a minute to start. Try again.");
  });

  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401 && token) {
    // The login expired. Start again at the login form.
    adminToken.clear();
    window.location.reload();
  }
  if (!response.ok || !body) throw new Error(body?.error ?? `Request failed (${response.status})`);
  return body;
}

export const adminApi = {
  login: (password: string) =>
    request<{ success: boolean; token: string }>('/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  analytics: () => request<AdminAnalytics>('/analytics'),

  withdrawals: () => request<AdminWithdrawals>('/withdrawals'),

  users: (q = '', take = 50, skip = 0) =>
    request<{ total: number; users: AdminUserRow[] }>(
      `/users?q=${encodeURIComponent(q)}&take=${take}&skip=${skip}`
    ),

  updateUser: (id: string, patch: Partial<AdminUserRow> & { coinsBefore?: number }) =>
    request<{ success: boolean }>(`/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  banUser: (id: string, banned: boolean) =>
    request<{ success: boolean; banned: boolean }>(`/users/${id}/ban`, {
      method: 'POST',
      body: JSON.stringify({ banned }),
    }),

  deleteUser: (id: string) =>
    request<{ success: boolean }>(`/users/${id}`, { method: 'DELETE' }),

  sessions: (suspiciousOnly = false, take = 60) =>
    request<{ sessions: AdminSessionRow[] }>(
      `/sessions?take=${take}${suspiciousOnly ? '&suspicious=true' : ''}`
    ),

  deleteSession: (id: string) =>
    request<{ success: boolean }>(`/sessions/${id}`, { method: 'DELETE' }),

  claims: (status = 'all', take = 60) =>
    request<{ claims: AdminClaimRow[] }>(`/claims?status=${status}&take=${take}`),

  moderateClaim: (id: string, status: 'approved' | 'rejected') =>
    request<{ success: boolean; status: string }>(`/claims/${id}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  getConfig: () => request<{ config: AdminConfig }>('/config'),

  updateConfig: (patch: Partial<AdminConfig>) =>
    request<{ success: boolean; config: AdminConfig }>('/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
};
