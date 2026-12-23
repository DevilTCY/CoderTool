import { useId, useState, type ReactNode } from 'react';

export function SplitWorkspace({ children, context }: { children: ReactNode; context: ReactNode }) {
  return <div className="split-workspace"><div className="workspace-main">{children}</div>{context}</div>;
}

export function ContextPanel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return <aside className="panel context-panel" aria-labelledby={`${id}-title`} data-expanded={expanded}>
    <header className="section-head"><h2 id={`${id}-title`}>{title}</h2><button className="context-toggle" aria-expanded={expanded} aria-controls={`${id}-body`} onClick={() => setExpanded(!expanded)}>{expanded ? '收起详情' : '展开详情'}</button></header>
    <div className="context-body" id={`${id}-body`}>{children}</div>
    {actions && <div className="context-actions">{actions}</div>}
  </aside>;
}
