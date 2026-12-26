// B-164 接続先に届かなかったわけを、「fetch failed」のままにせず、原因の分かる文にする（AI の接続の確かめと GitHub。FR-07・FR-127）
export const UNREACHABLE = 'ソフトウェアファウンドリのサーバから接続先に届きません。ネットワークの担当に確かめてください';

// プロキシが CONNECT を断ったときの誤り（ai/proxy.ts の tunnel が投げる）
export class ProxyRefused extends Error {
  constructor(readonly status: number) { super(`プロキシが ${status} を返しました`); }
}

type Cause = { code?: unknown; hostname?: unknown; address?: unknown; port?: unknown; name?: unknown; message?: unknown; cause?: unknown };
const CERT = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ERR_TLS/;

// 届かなかった誤りなら、わけの文に「。ソフトウェアファウンドリのサーバから…」を付けて返す。届いた（HTTP の答えがあった）誤りなどは null
export function netReason(e: unknown): string | null {
  const chain: Cause[] = [];
  for (let x: unknown = e; x && typeof x === 'object' && chain.length < 6; x = (x as Cause).cause) chain.push(x as Cause);
  const refused = chain.find((c) => c instanceof ProxyRefused) as ProxyRefused | undefined;
  if (refused) return `プロキシが接続を断りました（HTTP ${refused.status}${refused.status === 407 ? '。プロキシの認証を確かめてください' : ''}）。${UNREACHABLE}`;
  const at = chain.find((c) => typeof c.code === 'string');
  const code = typeof at?.code === 'string' ? at.code : '';
  const host = typeof at?.hostname === 'string' ? at.hostname : '';
  const where = typeof at?.address === 'string' ? `${at.address}${at.port ? `:${String(at.port)}` : ''}` : host;
  const timeout = chain.some((c) => c.name === 'TimeoutError' || c.name === 'ConnectTimeoutError');
  const reason = code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? `接続先の名前を引けません（${host || '名前が分かりません'}）`
    : timeout || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' ? '接続がタイムアウトしました'
    : CERT.test(code) ? `サーバの証明書を確かめられません（${code}）`
    : code === 'ECONNREFUSED' ? `接続を断られました（${where || '接続先'}）`
    : code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET' ? '接続が途中で切れました'
    : null;
  if (reason) return `${reason}。${UNREACHABLE}`;
  // どれにも当たらないが届かなかった（fetch failed など）ときは、元の文とわけの後に同じ文を付ける
  const top = chain[0];
  if (top && (top.message === 'fetch failed' || code)) {
    const detail = [code, chain.length > 1 && typeof chain[chain.length - 1].message === 'string' ? chain[chain.length - 1].message : ''].filter(Boolean).join(': ');
    return `${String(top.message)}${detail ? `（${detail}）` : ''}。${UNREACHABLE}`;
  }
  return null;
}
