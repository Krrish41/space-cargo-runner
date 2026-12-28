import { BACKEND_URL } from './config';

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

/** JSON request to the backend. A body makes it a POST. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server", 0);
  }

  const data = (await res.json().catch(() => null)) as (T & { success?: boolean; message?: string; error?: string }) | null;
  if (!res.ok || !data || data.success === false) {
    throw new ApiError(data?.message || data?.error || `Request failed (${res.status})`, res.ok ? 502 : res.status);
  }
  return data;
}
