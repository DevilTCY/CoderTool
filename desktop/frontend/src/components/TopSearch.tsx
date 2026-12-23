import { useEffect, useId, useRef, useState } from 'react';
import { IconSearch, IconChevronRight } from '../icons';
import type { SearchResult, SearchTarget } from '../features/search';

export function TopSearch({ query, onQuery, results, navigate }: {
  query: string;
  onQuery: (value: string) => void;
  results: SearchResult[];
  navigate: (route: string, target?: SearchTarget) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const options = useRef(new Map<number, HTMLDivElement>());
  const id = useId();
  const visible = open && !!query.trim();
  useEffect(() => {
    if (visible && active >= 0) options.current.get(active)?.scrollIntoView({ block: 'nearest' });
  }, [visible, active]);
  const choose = async (result: SearchResult) => {
    if (pending) return;
    setPending(true);
    try {
      if (await navigate(result.route, result.target)) {
        setOpen(false);
        onQuery('');
        input.current?.focus();
      }
    } finally { setPending(false); }
  };
  return <div className="search" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <IconSearch size={16} />
    <input ref={input} role="combobox" aria-label="搜索功能、设备、配置、任务、接口" placeholder="搜索功能、设备、配置、任务、接口…"
      aria-expanded={visible} aria-controls={`${id}-results`} aria-autocomplete="list"
      aria-activedescendant={visible && active >= 0 && results[active] ? `${id}-${active}` : undefined}
      value={query} onFocus={() => setOpen(true)} onChange={event => { onQuery(event.target.value); setActive(-1); setOpen(true); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setActive(-1); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true);
          if (results.length) setActive(index => event.key === 'ArrowDown' ? (index + 1) % results.length : (index <= 0 ? results.length : index) - 1);
        }
        if (event.key === 'Enter' && visible && results[active >= 0 ? active : 0]) { event.preventDefault(); void choose(results[active >= 0 ? active : 0]); }
      }} />
    {query && <button className="search-clear" aria-label="清空搜索" onClick={() => { onQuery(''); setActive(-1); input.current?.focus(); }}>×</button>}
    {visible && <div className="search-results" id={`${id}-results`} role="listbox" aria-label="搜索结果">
      <p className="search-count" role="status">{results.length ? `${results.length} 个结果` : '没有匹配结果，请尝试功能名、设备地址、文件名或任务 ID。'}</p>
      {(['功能', '设备', '配置', '本次会话任务', 'API 接口文档', 'API 接口'] as const).map(group => results.some(result => result.group === group) && <div role="group" aria-label={group} key={group}>
        <p className="search-group">{group}</p>
        {results.map((result, index) => result.group === group && <div role="option" key={result.key} id={`${id}-${index}`} aria-selected={active === index} ref={node => { if (node) options.current.set(index, node); else options.current.delete(index); }}>
          <button disabled={pending} onClick={() => void choose(result)}><span>{result.label}<small>{result.detail}</small></span><IconChevronRight size={14} /></button>
        </div>)}
      </div>)}
    </div>}
  </div>;
}
