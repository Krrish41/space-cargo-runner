import { ANSWER_TIMEOUT_MS, BACKEND_URL } from './config';
import { pilotKey } from './pilotKey';

export class ApiError extends Error {
  /** HTTP status, or 0 when the server could not be reached. */
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }

  /** True when the same request may work later. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** Public data, without the pilot's key. */
export const publicApi = <T>(path: string): Promise<T> => request<T>(path);

/** A request as this browser's pilot. A body makes it a POST. */
export const api = <T>(path: string, body?: unknown): Promise<T> => {
  const headers: Record<string, string> = { Authorization: `Bearer ${pilotKey()}` };
  if (body === undefined) return request<T>(path, { headers });
  headers['Content-Type'] = 'application/json';
  return request<T>(path, { method: 'POST', headers, body: JSON.stringify(body) });
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, { ...init, signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
  } catch {
    throw new ApiError("Can't reach the server", 0);
  }

  const data = (await res.json().catch(() => null)) as (T & { success?: boolean; message?: string; error?: string }) | null;
  if (!res.ok || !data || data.success === false) {
    throw new ApiError(data?.message || data?.error || `Request failed (${res.status})`, res.ok ? 502 : res.status);
  }
  return data;
}
