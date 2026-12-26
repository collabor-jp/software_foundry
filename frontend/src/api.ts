import type { ApiErrorBody, JobRef, JobView } from '../../shared/types';

// B-056 画面・API は、社内の ALB で割り当てられたパス（例: /factory）の下にある
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const API = `${BASE}/api`;

export class ApiError extends Error {
  constructor(public status: number, message: string, public details: string[] = [], public field?: ApiErrorBody['field']) {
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
    throw new ApiError(0, '処理に失敗しました。（サーバにつながりません）');
  }
  // 誤ったパスワードと 2 段階認証のコード（B-152）は、ログインの画面のまま理由を出す
  if (res.status === 401 && url !== `${API}/auth/login` && url !== `${API}/auth/totp`) window.dispatchEvent(new CustomEvent('factory:logout'));
  if (!res.ok) {
    const b = (await res.json().catch(() => ({ error: '処理に失敗しました。' }))) as ApiErrorBody;
    throw new ApiError(res.status, b.error, b.details ?? [], b.field);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', `${API}${url}`),
  post: <T>(url: string, body?: unknown) => request<T>('POST', `${API}${url}`, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', `${API}${url}`, body ?? {}),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', `${API}${url}`, body ?? {}),
  delete: <T>(url: string, body?: unknown) => request<T>('DELETE', `${API}${url}`, body),
  upload: <T>(url: string, form: FormData) => request<T>('POST', `${API}${url}`, form),
  // ファイルの中身（B-130）。ダウンロードのリンクは href に apiUrl を使う
  bytes: async (url: string): Promise<ArrayBuffer> => {
    const res = await fetch(`${API}${url}`, { credentials: 'same-origin' }).catch(() => { throw new ApiError(0, '処理に失敗しました。（サーバにつながりません）'); });
    if (!res.ok) {
      const b = (await res.json().catch(() => ({ error: '処理に失敗しました。' }))) as ApiErrorBody;
      throw new ApiError(res.status, b.error, b.details ?? [], b.field);
    }
    return res.arrayBuffer();
  },
};
export const apiUrl = (url: string) => `${API}${url}`;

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
