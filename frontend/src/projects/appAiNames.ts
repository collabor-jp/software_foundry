import type { AppAiProvider } from '../../../shared/types';

// FR-141 作ったアプリの生成 AI の接続先の名前（docs/design-features.md SC-17。B-194）
export const PROVIDER_NAMES: Record<AppAiProvider, string> = { anthropic: 'Anthropic（Claude）', foundry: 'Microsoft Foundry（Anthropic の形）' };
