import { useEffect, useRef, useState } from 'react';
import { localDateTime } from '../features/atlas-time';

function parseLocal(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return new Date();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

export function LogDateTimePicker({ label, value, change, disabled }: {
  label: string;
  value: string;
  change: (value: string) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => parseLocal(value));
  const [position, setPosition] = useState({ top: 0, left: 0, width: 338 });
  const openPicker = () => {
    if (disabled || open) return;
    setDate(parseLocal(value));
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      const rect = input.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(338, window.innerWidth - 20);
      setPosition({ width, left: Math.max(10, Math.min(rect.left, window.innerWidth - width - 10)), top: rect.bottom + 360 < window.innerHeight ? rect.bottom + 7 : Math.max(10, rect.top - 366) });
    };
    reposition();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); input.current?.focus(); } };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!input.current?.contains(target) && !popover.current?.contains(target)) setOpen(false);
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const setPart = (part: 'hours' | 'minutes' | 'seconds', n: number) => setDate(prev => {
    const next = new Date(prev);
    if (part === 'hours') next.setHours(n);
    if (part === 'minutes') next.setMinutes(n);
    if (part === 'seconds') next.setSeconds(n);
    return next;
  });
  const year = date.getFullYear(), month = date.getMonth();
  const first = (new Date(year, month, 1).getDay() + 6) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const changeMonth = (delta: number) => setDate(prev => {
    const next = new Date(prev);
    next.setDate(1);
    next.setMonth(next.getMonth() + delta);
    next.setDate(Math.min(prev.getDate(), new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
    return next;
  });
  const confirm = (next = date) => {
    change(localDateTime(next));
    setOpen(false);
    input.current?.focus({ preventScroll: true });
  };
  return <div className="field atlas-time-field">
    <label htmlFor={`atlas-logtime-${label}`}>{label}</label>
    <input id={`atlas-logtime-${label}`} ref={input} readOnly disabled={disabled} value={value ? value.replace('T', ' ') : ''} placeholder="点击选择日期和时间" aria-haspopup="dialog" aria-expanded={open} onClick={openPicker} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPicker(); } }} />
    {open && <div ref={popover} className="atlas-time-picker" role="dialog" aria-label={`${label}选择器`} aria-modal="false" style={{ top: position.top, left: position.left, width: position.width }}>
      <div className="atlas-time-top"><button type="button" aria-label="上一月" onClick={() => changeMonth(-1)}>‹</button><strong>{year} 年 {String(month + 1).padStart(2, '0')} 月</strong><button type="button" aria-label="下一月" onClick={() => changeMonth(1)}>›</button></div>
      <div className="atlas-calendar">{weekdays.map(day => <span className="atlas-weekday" key={day}>{day}</span>)}{Array.from({ length: first }, (_, i) => <span key={`pad-${i}`} />)}{Array.from({ length }, (_, i) => i + 1).map(day => <button type="button" key={day} aria-label={`${year}-${month + 1}-${day}`} aria-pressed={day === date.getDate()} className={day === date.getDate() ? 'chosen' : ''} onClick={() => setDate(prev => { const next = new Date(prev); next.setDate(day); return next; })}>{day}</button>)}</div>
      <div className="atlas-clock-row">{([['hours', '时', 24], ['minutes', '分', 60], ['seconds', '秒', 60]] as const).map(([part, text, max]) => <label key={part}>{text}<select aria-label={text} value={date[`get${part[0].toUpperCase()}${part.slice(1)}` as 'getHours'|'getMinutes'|'getSeconds']()} onChange={e => setPart(part, Number(e.target.value))}>{Array.from({ length: max }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}</option>)}</select></label>)}</div>
      <div className="atlas-time-actions"><button type="button" className="atlas-now" onClick={() => confirm(new Date())}>此刻</button><span /><button type="button" onClick={() => { setOpen(false); input.current?.focus(); }}>取消</button><button type="button" className="primary" onClick={() => confirm()}>确定</button></div>
    </div>}
  </div>;
}
