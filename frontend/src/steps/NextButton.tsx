import { Button } from '../components/ui';
import { useCallback } from 'react';

// 1. の「次へ」。押したら段階 to へ移る（移れるかの判定はバックエンド。BR-05）
export function NextButton({ to, disabled, onMove }: { to: number; disabled: boolean; onMove: (to: number) => Promise<void> }): React.JSX.Element {
  const onClick = useCallback((): void => {
    onMove(to);
  }, [onMove, to]);
  return <Button nav disabled={disabled} onClick={onClick}>次へ</Button>;
}
