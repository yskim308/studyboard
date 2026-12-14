import type { ColorKey, JoinResponse } from '../types';

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.code || 'error', data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export function createRoom(payload: { name: string; color: ColorKey; title: string }) {
  return request<JoinResponse>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function joinRoom(code: string, payload: { name: string; color: ColorKey }) {
  return request<JoinResponse>(`/api/rooms/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
