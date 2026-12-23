import { useEffect, useRef, type InputHTMLAttributes } from 'react';
import { IconCheck, IconClose, IconClock, IconWarning } from '../icons';
export function TriStateCheckbox({ mixed, ...props }: InputHTMLAttributes<HTMLInputElement> & { mixed: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed; }, [mixed]);
  return <input {...props} ref={ref} type="checkbox" aria-checked={mixed ? 'mixed' : !!props.checked} />;
}
export function StateBadge({ status }: { status: string }) {
  const info = ({ running: ['运行中', IconClock], succeeded: ['成功', IconCheck], failed: ['失败', IconWarning], cancelled: ['取消', IconClose] } as const)[status as 'running' | 'succeeded' | 'failed' | 'cancelled'];
  const Icon = info?.[1] || IconClock;
  return <span className={`badge task-status task-status-${status}`}><Icon size={12} />{info?.[0] || status || '未知'}</span>;
}
