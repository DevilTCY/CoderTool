import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck } from '../icons';

type Props = {
  title: string;
  subtitle: string;
  dirty: boolean;
  confirm: boolean;
  kind: 'log' | 'build';
  indexLabel: string;
  indexAction?: ReactNode;
  index: ReactNode;
  children: ReactNode;
  listenKeys?: boolean;
  onAskClose: () => void;
  onKeep: () => void;
  onDiscard: () => void;
  onSave: () => void;
};

export function ReadingDesk({ title, subtitle, dirty, confirm, kind, indexLabel, indexAction, index, children, listenKeys = true, onAskClose, onKeep, onDiscard, onSave }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const ask = useRef(onAskClose);
  ask.current = onAskClose;
  useEffect(() => {
    if (!listenKeys) return;
    const node = root.current;
    const previously = document.activeElement as HTMLElement | null;
    node?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        ask.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>('button, input, textarea, select')].filter(item => !item.hidden && !item.hasAttribute('disabled'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previously?.isConnected) previously.focus();
    };
  }, [confirm, listenKeys]);
  return createPortal(<div className="desk-scrim">
    <div ref={root} className={`desk${kind === 'log' ? ' is-log' : ''}`} role="dialog" aria-modal="true" aria-labelledby="desk-title" tabIndex={-1}>
      <header className="desk-hd">
        <div><h2 id="desk-title">{title}</h2><p>{subtitle}</p></div>
        {dirty && !confirm && <span className="tag warn">未保存</span>}
        <button type="button" className="desk-x" aria-label="关闭" onClick={onAskClose}>×</button>
      </header>
      <div className="desk-body">
        <aside className="desk-index"><header><span>{indexLabel}</span>{indexAction}</header><div className="index-scroll">{index}</div></aside>
        <div className="desk-doc">{children}</div>
      </div>
      <footer className="desk-ft">
        {confirm ? <div className="confirm-line"><b>放弃未保存的修改？</b><div className="btn-row"><button type="button" className="btn sm" onClick={onKeep}>继续编辑</button><button type="button" className="btn sm danger" onClick={onDiscard}>放弃并关闭</button></div></div> : <>
          <span className="status">{dirty ? '有未保存修改。关闭不会写入配置。' : '已与当前配置一致。'}</span>
          <div className="btn-row"><button type="button" className="btn" onClick={onAskClose}>{dirty ? '放弃修改' : '关闭'}</button><button type="button" className="btn primary" disabled={!dirty} onClick={onSave}><IconCheck size={15} />保存</button></div>
        </>}
      </footer>
    </div>
  </div>, document.querySelector('.app.atlas') ?? document.body);
}
