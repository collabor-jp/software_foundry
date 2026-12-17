import type { Phase } from '../../shared/types';

// 日時は YYYY-MM-DD HH:mm で出す（docs/coding-conventions.md 6.4.）
export const dateTime = (iso: string) => iso.slice(0, 16).replace('T', ' ');
export const hours = (h: number | null) => (h === null ? '—' : h.toFixed(1));
export const PHASE_CLASS: Record<Phase, string> = {
  '0→1': 'bg-p1-bg text-p1',
  '1→10': 'bg-p2-bg text-p2',
  '10→100': 'bg-p3-bg text-p3',
};
export const PHASE_LABEL: Record<Phase, string> = { '0→1': '0→1 プロトタイピング', '1→10': '1→10 初版を作る', '10→100': '10→100 改善を続ける' };
