import { useEffect } from 'react';
import type { BuildProgress } from '../features/build-progress';
import type { Event, Task } from '../bridge';
import { IconChevronDown, IconClock } from '../icons';

type Props = {
  active?: Task;
  tasks: Task[];
  events: Event[];
  progress?: BuildProgress;
  showProgress: boolean;
  open: boolean;
  tab: 'current' | 'history';
  onTab: (tab: 'current' | 'history') => void;
  onToggle: () => void;
  onCancel: () => void;
};

function taskStatus(status: string) {
  return ({ running: '进行中', succeeded: '完成', failed: '失败', cancelled: '已取消' } as Record<string, string>)[status] || status;
}

function stamp(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return value;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

/** v12 工具栏中央的活动胶囊：任务状态的唯一入口，点开是执行历史 / 当前任务面板。 */
export function ActivityCapsule({ active, tasks, progress, showProgress, open, onToggle, onCancel }: Props) {
  const last = [...tasks].reverse().find(task => task.status !== 'running');
  const tone = active ? 'running' : '';
  const detail = active ? (active.message || '任务进行中') : last ? `上次 · ${last.kind} · ${stamp(last.ended) || last.started}` : '同一时间只能运行一项任务';
  return <div className="act-wrap" role="status" aria-live="polite">
    <button type="button" className={`act-cap ${tone}`} aria-expanded={open} aria-haspopup="dialog" title={active ? '查看任务详情' : '执行历史'} onClick={onToggle}>
      <i className="state" />
      <span className="kind">{active ? active.kind : '就绪'}</span>
      <span className="detail">{detail}</span>
      {active && showProgress && progress ? <><span className="prog"><span className="bar-track"><i style={{ width: `${progress.percent}%` }} /></span></span><span className="pct">{progress.percent}%</span></> : active ? <span className="prog"><span className="bar-track indet"><i /></span></span> : null}
      <span className="more">{active ? <IconChevronDown size={15} /> : <IconClock size={15} />}</span>
    </button>
    {active && <button type="button" className="act-stop" aria-label="取消任务" title="取消任务" onClick={onCancel}><svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg></button>}
  </div>;
}

export function ActivityPanel({ active, tasks, events, open, tab, onTab, onToggle, onCancel }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) onToggle(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onToggle]);
  if (!open) return null;
  const history = [...tasks].reverse().filter(task => task.id !== active?.id);
  const lines = events.slice(-80).map(event => `${event.timestamp}  ${event.type}  ${String(event.payload.message || '')}`);
  return <>
    <div className="act-scrim" onClick={onToggle} />
    <section className="act-panel" role="dialog" aria-label="任务活动">
      <header className="act-hd">
        <div><h3>{active ? active.kind : '执行历史'}</h3><div className="sub">{active ? (active.message || '任务进行中') : '本次会话的执行记录'}</div></div>
        <div className="btn-row">{active && <button type="button" className="btn sm danger" onClick={onCancel}>取消任务</button>}<button type="button" className="btn sm" onClick={onToggle}>关闭</button></div>
      </header>
      <div className="taskdrawer" role="region" aria-label="任务详情">
        <div className="task-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'current'} className={tab === 'current' ? 'on' : ''} onClick={() => onTab('current')}>当前任务</button>
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => onTab('history')}>最近执行<span className="cnt">{history.length}</span></button>
        </div>
        <div className="taskdrawer-bd">
          {tab === 'current' ? (lines.length ? <pre className="evlog">{lines.join('\n')}</pre> : <p className="hint">还没有执行事件。开始日志采集或编译发布后，记录会显示在这里。</p>) : history.length ? history.map(task => <div className="histrow" key={task.id}><div className="t"><b>{task.kind}</b><small>{task.started} · {taskStatus(task.status)}{task.message ? ` · ${task.message}` : ''}</small></div></div>) : <p className="hint">本次还没有完成的任务。</p>}
        </div>
      </div>
    </section>
  </>;
}
