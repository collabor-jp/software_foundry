import type { ApiErrorBody, JobRef, JobView } from '../../shared/types';

export class ApiError extends Error {
  constructor(public status: number, message: string, public details: string[] = []) {
    super(message);
  }
}

// API の呼び出しはここだけ。エラーの文言はバックエンドの応答（error）をそのまま使う
async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  // 前のエラーは、次に何かを変える操作を始めたときに消す（成功の知らせで上書きしないため。B-042）
  if (method !== 'GET') window.dispatchEvent(new CustomEvent('factory:act'));
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(0, '処理に失敗しました。（サーバーにつながりません）');
  }
  if (res.status === 401 && url !== '/api/auth/login') window.dispatchEvent(new CustomEvent('factory:logout'));
  if (!res.ok) {
    const b = (await res.json().catch(() => ({ error: '処理に失敗しました。' }))) as ApiErrorBody;
    throw new ApiError(res.status, b.error, b.details ?? []);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', `/api${url}`),
  post: <T>(url: string, body?: unknown) => request<T>('POST', `/api${url}`, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', `/api${url}`, body ?? {}),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', `/api${url}`, body ?? {}),
  delete: <T>(url: string) => request<T>('DELETE', `/api${url}`),
  upload: <T>(url: string, form: FormData) => request<T>('POST', `/api${url}`, form),
};

export const isJob = (x: unknown): x is JobRef => typeof x === 'object' && x !== null && 'jobId' in x;

// 処理の進み具合を 1 秒ごとに取る
export async function waitJob(jobId: number, onUpdate: (j: JobView) => void): Promise<JobView> {
  for (;;) {
    const j = await api.get<JobView>(`/jobs/${jobId}`);
    onUpdate(j);
    if (j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 1000));
  }
}
