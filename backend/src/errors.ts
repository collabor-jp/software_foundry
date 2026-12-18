export class AppError extends Error {
  field?: 'password';
  constructor(public status: number, message: string, public details?: string[]) {
    super(message);
  }
}

export const bad = (m: string, d?: string[]) => new AppError(400, m, d);
export const unauthorized = (m: string) => new AppError(401, m);
export const forbidden = (m: string) => new AppError(403, m);
export const notFound = (m: string) => new AppError(404, m);
export const conflict = (m: string, d?: string[]) => new AppError(409, m, d);
export const tooLarge = (m: string) => new AppError(413, m);
export const upstream = (m: string, d?: string[]) => new AppError(502, m, d);
export const rule = (m: string, d?: string[]) => new AppError(422, m, d);
// BR-33 パスワードの入れ直しの誤り。画面はダイアログの欄の下に出す（B-056）
export const wrongPassword = (m: string) => Object.assign(new AppError(422, m), { field: 'password' as const });
