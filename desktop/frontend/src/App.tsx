import { DhcpWorkbench } from './pages/DhcpWorkbench';
import { BuildWorkbench } from './pages/BuildWorkbench';
import { CollectWorkbench } from './pages/CollectWorkbench';
import { CanvasPreviewPage } from './pages/CanvasPreviewPage';
import { LocalConfigs } from './pages/LocalConfigs';
import { ApiTestPage } from './pages/ApiTestPage';
import { ForgetFingerprint } from './pages/ForgetFingerprint';
import type { DeviceTrust } from './features/forget-host';
import { useRegistry } from './features/configs/registry';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { MotionConfig } from 'motion/react';
import { IconDoc, IconList, IconSearch, IconSun, IconMoon, IconMonitor, IconChevronRight, IconHammer, IconDownload, IconFolder, IconNetwork, IconApi, IconSettings, IconLayers, IconPlus, IconShield, IconInfo, IconTerminal, IconCheck, IconClock, IconEdit, IconKey, IconSidebar, IconClose } from './icons';
import { bootstrap, call, poll, chooseDirectory, chooseConfig, markUnsaved, previewDirectory, type LocalFile, reduceTask, type Ready, type View, type Config, type Device, type Status, type Event, type Task } from './bridge';
import { defaultNodeLogs } from './features/log-node';
import { ActivityCapsule, ActivityPanel } from './components/TaskBar';
import { emptyBuildProgress, freshBuildProgress, openBuildSession, reduceBuildProgress, showBuildProgress } from './features/build-progress';
import { normalizeTextScale, textScaleStops } from './settings';
import { DeviceCascade, DeviceCascadeMulti } from './components/DeviceCascade';
import { commandBlanks, commandDraftError, commandFillError, commandSummary, commandTitle, commandsFromFiles, filesFromCommands, fillCommandBlanks, type BuildCommandDraft } from './features/compile-command';
import { extractShared, nameOnly, ownSettingCount, suggestShared, type PublishNode as PublishNodeDraft } from './features/publish-nodes';
type NavItem = { group: string; label: string; to: string; icon: typeof IconDownload; planned?: boolean; foot?: boolean };
const navItems: NavItem[] = [
  { group: '工作台', label: '日志采集', to: '/collect', icon: IconDownload },
  { group: '工作台', label: '编译发布', to: '/build', icon: IconHammer },
  { group: '工作台', label: '设备', to: '/devices', icon: IconMonitor },
  { group: '工具', label: '画布预览', to: '/canvas', icon: IconLayers },
  { group: '工具', label: 'API 文档', to: '/api', icon: IconApi },
  { group: '工具', label: 'DHCP 模拟', to: '/dhcp', icon: IconNetwork },
  { group: '系统', label: '设置', to: '/settings', icon: IconSettings, foot: true }
];
const ReducedMotionContext = createContext(false);
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
function subscribeReducedMotion(onChange: () => void) {
  const query = matchMedia(reducedMotionQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
function getReducedMotion() {
  return matchMedia(reducedMotionQuery).matches;
}
function readTextScale() {
  return normalizeTextScale(localStorage.getItem('logsTool.scale'));
}
function Field({
  label,
  children
}: {
  label: string;
  children: ReactNode;
}) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
function Empty({
  title,
  children
}: {
  title: string;
  children: ReactNode;
}) {
  return <div className="empty"><IconDoc size={25} /><h3>{title}</h3><p>{children}</p></div>;
}
function ThemeSwitch() {
  const [value, setValue] = useState(() => localStorage.getItem('logsTool.theme') || 'system');
  useEffect(() => {
    const sync = () => setValue(localStorage.getItem('logsTool.theme') || 'system');
    window.addEventListener('logstool-theme', sync);
    return () => window.removeEventListener('logstool-theme', sync);
  }, []);
  useEffect(() => {
    const q = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.dataset.theme = value === 'system' ? q.matches ? 'dark' : 'light' : value;
    apply();
    q.addEventListener('change', apply);
    return () => q.removeEventListener('change', apply);
  }, [value]);
  return <div className="seg" role="group" aria-label="主题">{([['light', '浅色'], ['dark', '深色']] as const).map(([v, label]) => <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => {
      const apply = () => {
        setValue(v);
        localStorage.setItem('logsTool.theme', v);
        window.dispatchEvent(new window.Event('logstool-theme'));
      };
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply);else apply();
    }}>{label}</button>)}</div>;
}
function AtlasThemeToggle() {
  const [theme, setTheme] = useState(() => localStorage.getItem('logsTool.theme') || 'system');
  useEffect(() => {
    const sync = () => setTheme(localStorage.getItem('logsTool.theme') || 'system');
    window.addEventListener('logstool-theme', sync);
    return () => window.removeEventListener('logstool-theme', sync);
  }, []);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (query.matches ? 'dark' : 'light') : theme; };
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [theme]);
  const actual = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  return <button className="icon-btn" aria-label={actual === 'dark' ? '切换浅色模式' : '切换深色模式'} title={actual === 'dark' ? '切换浅色模式' : '切换深色模式'} onClick={() => {
    const next = (document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    localStorage.setItem('logsTool.theme', next); setTheme(next);
    window.dispatchEvent(new window.Event('logstool-theme'));
  }}>{theme === 'dark' || (theme === 'system' && actual === 'dark') ? <IconSun size={19} /> : <IconMoon size={19} />}</button>;
}
type DialogOptions = {
  title: string;
  message: string;
  detail?: string;
  error?: boolean;
  actions: { value: string; label: string; kind?: 'primary' | 'danger' }[];
};
const FeedbackContext = createContext({
  error: (_message: string) => {},
  notice: (_message: string) => {},
  confirm: async (_message: string): Promise<boolean> => false
});
type ConfigNavigationGuard = { current: (() => Promise<boolean>) | null };
function useAppDialog() {
  const [options, setOptions] = useState<DialogOptions>();
  const resolver = useRef<((value: string) => void) | null>(null);
  const ask = (next: DialogOptions): Promise<string> => {
    if (resolver.current) return Promise.resolve('cancel');
    return new Promise(resolve => { resolver.current = resolve; setOptions(next); });
  };
  const finish = (value: string) => {
    const resolve = resolver.current;
    resolver.current = null;
    setOptions(undefined);
    resolve?.(value);
  };
  return { ask, dialog: options && <AppDialog options={options} onFinish={finish} /> };
}
export function AppDialog({ options, onFinish }: { options: DialogOptions; onFinish: (value: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => { dialog.close(); if (trigger?.isConnected) trigger.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={ref} className={`app-dialog modal${options.detail ? ' wide' : ''}`} aria-labelledby={`${id}-title`} aria-describedby={options.detail ? `${id}-message ${id}-line` : `${id}-message`} onCancel={event => { event.preventDefault(); if (!options.error) onFinish('cancel'); }}>
    <header className="modal-hd"><h3 id={`${id}-title`}>{options.title}</h3></header>
    <div className="modal-bd"><p role={options.error ? 'alert' : undefined} id={`${id}-message`} style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{options.message}</p>
    {options.detail && <pre className="evlog forget-dialog-line" id={`${id}-line`}>{options.detail}</pre>}</div>
    <div className="modal-ft">{options.actions.map(action => <button key={action.value} autoFocus={action.value === 'cancel'} className={`btn ${action.kind || ''}`} onClick={() => onFinish(action.value)}>{action.label}</button>)}</div>
  </dialog>;
}
export default function App() {
  const reduceMotion = useSyncExternalStore(subscribeReducedMotion, getReducedMotion);
  const [textScale, setTextScale] = useState(readTextScale);
  const nav = useNavigate(),
    location = useLocation();
  const path = location.pathname === '/' ? '/collect' : location.pathname;
  const [ready, setReady] = useState<Ready>();
  const [view, setView] = useState<View>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [events, setEvents] = useState<Event[]>([]);
  const eventsRef = useRef<Event[]>([]);
  const buildSession = useRef('');
  const [buildProgress, setBuildProgress] = useState(emptyBuildProgress);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const setError = (message: string) => { if (message) setErrors(old => [...new Set([...old, ...message.split('\n').map(line => line.trim()).filter(Boolean)])]); };
  const [notice, updateNotice] = useState<{ message: string }>();
  const setNotice = (message: string) => updateNotice({ message });
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => updateNotice(undefined), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => { if (view?.error) setError(`配置加载失败：${view.error}`); }, [view?.error]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(0);
  const [search, setSearch] = useState('');
  const [forgetHeading, setForgetHeading] = useState<string | null>(null);
  const [pendingForget, setPendingForget] = useState<string | null>(null);
  const reportForgetHeading = useCallback((desc: string | null) => setForgetHeading(desc), []);
  const clearPendingForget = useCallback(() => setPendingForget(null), []);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskTab, setTaskTab] = useState<'current' | 'history'>('history');
  const [railMin, setRailMin] = useState(() => localStorage.getItem('logsTool.rail') === 'min');
  const toggleRail = () => setRailMin(old => { localStorage.setItem('logsTool.rail', old ? 'full' : 'min'); return !old; });
  const toggleTaskPanel = useCallback(() => setTaskOpen(open => !open), []);
  const { ask, dialog } = useAppDialog();
  const configNavigationGuard = useRef<(() => Promise<boolean>) | null>(null);
  const apiNavigationGuard = useRef<(() => Promise<boolean>) | null>(null);
  const collectGuard = useRef<(() => Promise<boolean>) | null>(null);
  const buildGuard = useRef<(() => Promise<boolean>) | null>(null);
  const navigationPending = useRef(false);
  const pageAction = useRef<(() => void) | null>(null);
  useEffect(() => {
    document.documentElement.style.fontSize = `${textScale * .14}px`;
  }, [textScale]);
  const alive = useRef(true);
  const terminal = useRef(new Map<string, Event>());
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(n => n + 1);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(n => n - 1);
    }
  };
  const loadDevices = async () => {
    const r = await call<{
      devices: Device[];
    }>('devices.list');
    const list = r.devices || [];
    setDevices(list);
    return list;
  };
  const refreshDevices = async () => { await loadDevices(); };
  const [autoChecks, setAutoChecks] = useState<Record<string, DeviceCheck>>({});
  const checkDevicesOnStartup = (list: Device[]) => {
    for (const { id } of list) {
      if (!id) continue;
      setAutoChecks(old => ({ ...old, [id]: { checking: true } }));
      const settle = (status: Status) => {
        if (!alive.current) return;
        setAutoChecks(old => ({ ...old, [id]: { status, at: Date.now() } }));
        setStatuses(old => ({ ...old, [id]: status }));
      };
      call<Status[]>('devices.check', { ids: [id] }).then(
        r => settle({ ...r[0], alias: id }),
        e => settle({ alias: id, state: 'error', message: e instanceof Error ? e.message : String(e) })
      );
    }
  };
  const boot = () => run(async () => {
    const r = await bootstrap(true);
    setReady(r);
    setView(r.view);
    checkDevicesOnStartup(await loadDevices());
  });
  useEffect(() => {
    alive.current = true;
    void run(async () => {
      const r = await bootstrap();
      if (alive.current) {
        setReady(r);
        setView(r.view);
        const list = await loadDevices();
        if (alive.current) checkDevicesOnStartup(list);
      }
    });
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const batch = await poll();
        if (stopped) return;
        const session = buildSession.current;
        const accepted = session ? batch.filter(event => event.taskId === session) : batch;
        const retained = session ? eventsRef.current.filter(event => event.taskId === session) : eventsRef.current;
        const nextEvents = [...retained, ...accepted].slice(-2000);
        eventsRef.current = nextEvents;
        setEvents(nextEvents);
        setBuildProgress(prev => {
          const base = session && prev.taskId !== session ? freshBuildProgress(session) : prev;
          return accepted.reduce(reduceBuildProgress, base);
        });
        for (const e of batch) {
          if (e.type === 'log.terminal') {
            if (!terminal.current.has(e.taskId)) {
              const current = !session || e.taskId === session;
              if (current && e.payload.status === 'failed') setError(String(e.payload.message || '任务执行失败'));
              else if (current) setNotice(String(e.payload.message || '任务已结束'));
            }
            terminal.current.set(e.taskId, e);
          }
          setTasks(old => reduceTask(old, e));
          if (e.type === 'ssh.status') {
            const status = e.payload as unknown as Status;
            setStatuses(old => ({
              ...old,
              [status.alias]: status
            }));
          }
        }
      } catch (e) {
        if (!stopped) setError(String(e));
      } finally {
        if (!stopped) timer = setTimeout(tick, 350);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ready]);
  useEffect(() => {
    markUnsaved(dirty);
  }, [dirty]);
  const go = async (to: string, state?: unknown) => {
    if (navigationPending.current) return false;
    if (to === path && state === undefined) return true;
    navigationPending.current = true;
    try {
      if (path === '/configs' && configNavigationGuard.current && !await configNavigationGuard.current()) return false;
      if (path === '/api' && apiNavigationGuard.current && !await apiNavigationGuard.current()) return false;
      if (path === '/collect' && to !== path && collectGuard.current && !await collectGuard.current()) return false;
      if (path === '/build' && to !== path && buildGuard.current && !await buildGuard.current()) return false;
      setDirty(false);
      setSearch('');
      nav(to, state === undefined ? undefined : { state });
      return true;
    } finally { navigationPending.current = false; }
  };
  const mutate = async (method: string, params: unknown = {}) => {
    if (method === 'config.save') assertEditorsValid();
    const r = await call<{
      view: View;
    }>(method, params);
    if (r.view) {
      if (method === 'config.rename' || method === 'config.setDefault') {
        setView(old => old ? { ...r.view, config: old.config } : r.view);
      } else {
        setView(r.view);
        setDirty(false);
      }
      setNotice('配置已更新');
    }
    return r;
  };
  const start = async (method: string, params: unknown, kind: string) => {
    if (tasks.some(task => task.status === 'running')) {
      setNotice('已有任务在运行');
      return;
    }
    const r = await call<{
      taskId: string;
    }>(method, params);
    if (method === 'build.start') {
      const opened = openBuildSession(eventsRef.current, r.taskId);
      buildSession.current = r.taskId;
      eventsRef.current = opened.events;
      setEvents(opened.events);
      setBuildProgress(opened.progress);
    } else buildSession.current = '';
    setTasks(old => {
      const next = [...old, {
        id: r.taskId,
        kind,
        status: 'running',
        started: new Date().toLocaleString(),
        message: ''
      }];
      const event = terminal.current.get(r.taskId);
      return event ? reduceTask(next, event) : next;
    });
    setNotice('任务已启动');
  };
  const active = tasks.find(t => t.status === 'running');
  const showBuildBar = showBuildProgress(buildProgress, tasks);
  const nodes = (view?.config.nodes || []).map(n => ({ ...n, logs: n.logs || [] }));
  const selected = navItems.find(item => item.to === path);
  const pageMeta: Record<string, { title: string; desc: string }> = {
    '/dashboard': { title: '日志采集', desc: '选择日志类型与时间范围，然后开始采集。' },
    '/collect': { title: '日志采集', desc: '选择日志类型与时间范围，然后开始采集。' },
    '/build': { title: '编译与发布', desc: '选择编译产物和发布目标，检查后开始。' },
    '/tasks': { title: '任务状态', desc: '查看当前任务进度、取消操作及本次会话记录。进行中的任务也显示在窗口底部。' },
    '/devices': { title: '设备', desc: '管理连接与信任，查看被哪些配置引用。' },
    '/configs': { title: '配置文件', desc: '选择配置类型，在左侧选择文件。节点在右侧列表中查看，详细内容在弹框里编辑。' },
    '/api': { title: 'API 文档', desc: '整理接口定义并生成调用计划，不会发送请求。' },
    '/sync': { title: '文件同步', desc: '选择本地文件和目标设备，预览文件同步内容。这里不会访问服务器。' },
    '/dhcp': { title: 'DHCP 报文模拟', desc: '按步骤编排客户端报文，在右侧逐包预览字段。直连发送并按事务号关联响应；中继只预览。' },
    '/files': { title: '远端目录', desc: '' },
    '/canvas': { title: '画布预览', desc: '打开本地 .canvas.tsx 并渲染初始画面。' },
    '/settings': { title: '设置', desc: '外观偏好与本机路径。' }
  };
  const baseMeta = pageMeta[path] || { title: selected?.label || '日志采集', desc: '' };
  const meta = path === '/devices' && forgetHeading !== null ? { title: '清除指纹', desc: forgetHeading } : baseMeta;
  const eyebrows: Record<string, string> = { '/canvas': 'TOOL / CANVAS', '/api': 'TOOL / API' };
  const eyebrow = path === '/devices' && forgetHeading !== null ? 'DEVICE / TRUST' : eyebrows[path] || '';
  const pageId = ({ '/dashboard': 'home', '/collect': 'logs', '/build': 'build', '/tasks': 'tasks', '/devices': 'devices', '/configs': 'configs', '/api': 'api', '/sync': 'sync', '/dhcp': 'dhcp', '/files': 'remote', '/canvas': 'canvas', '/settings': 'settings' } as Record<string, string>)[path] || 'home';
  if (location.pathname === '/' || path === '/servers' || path === '/dashboard') return <Navigate to="/collect" replace />;
  if (path === '/convers') return <Navigate to="/canvas" replace />;
  return <ReducedMotionContext.Provider value={reduceMotion}><MotionConfig reducedMotion={reduceMotion ? 'always' : 'never'}><FeedbackContext.Provider value={{ error: setError, notice: setNotice, confirm: async message => await ask({ title: '请确认操作', message, actions: [{ value: 'cancel', label: '取消' }, { value: 'confirm', label: '确认', kind: 'primary' }] }) === 'confirm' }}>
  <div className={`app atlas shell12 ${railMin ? 'rail-min' : ''}`}>
    <header className="appbar bar">
      <div className="bar-l">
      <button type="button" className="bar-btn" aria-label={railMin ? '展开侧边栏' : '收起侧边栏'} title={railMin ? '展开侧边栏' : '收起侧边栏'} onClick={toggleRail}><IconSidebar size={18} /></button>
      <button className="logo" onClick={() => void go('/collect')} aria-label="CoderTool"><div className="logo-mark" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 32 32" fill="none"><path d="M8 16h8M16 16V8.5h7M16 16v7.5h7" stroke="#0d3632" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /><circle cx="7" cy="16" r="3" fill="#0d3632" /><circle cx="24.5" cy="8.5" r="3" fill="#0d3632" /><circle cx="24.5" cy="23.5" r="3" fill="#0d3632" /></svg></div><strong>CoderTool</strong></button>
      <div className="appbar-center"><div className="appbar-search"><span className="search-icon"><IconSearch size={16} /></span><input aria-label="搜索功能、设备、配置" placeholder="搜索功能、设备、配置" value={search} onChange={e => setSearch(e.target.value)} />
        {search.trim() && <div className="search-results">
          {navItems.filter(item => item.label.toLowerCase().includes(search.trim().toLowerCase())).map(item => { const Icon = item.icon; return <button key={item.to} onClick={() => void go(item.to)}><Icon size={16} /><span><strong>{item.label}</strong><div className="muted tiny">功能入口</div></span></button>; })}
          {devices.filter(d => `${d.id} ${d.host}`.toLowerCase().includes(search.trim().toLowerCase())).map(d => <button key={d.id} onClick={() => void go('/devices')}><IconMonitor size={16} /><span><strong>{d.id}</strong><div className="muted tiny">{d.host} · 设备</div></span></button>)}
          {(view?.files || []).filter(file => file.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 6).map(file => <button key={file.name} onClick={() => void run(async () => { const log = /\.(log|logger)\.ya?ml$/i.test(file.name); if (log && path === '/collect' && collectGuard.current && !await collectGuard.current()) return; if (!(await go(log ? '/collect' : '/build', log ? undefined : { builder: file.name }))) return; if (log && view?.name !== file.name) await mutate('config.open', { name: file.name }); })}><IconDoc size={16} /><span><strong>{file.name}</strong><div className="muted tiny">{/\.(log|logger)\.ya?ml$/i.test(file.name) ? '日志采集规则' : '编译发布配置'}</div></span></button>)}
          {!navItems.some(item => item.label.toLowerCase().includes(search.trim().toLowerCase())) && !devices.some(d => `${d.id} ${d.host}`.toLowerCase().includes(search.trim().toLowerCase())) && !(view?.files || []).some(file => file.name.toLowerCase().includes(search.trim().toLowerCase())) && <div className="hint" style={{ padding: 14 }}>未找到匹配项</div>}
        </div>}
      </div></div>
      </div>
      <ActivityCapsule active={active} tasks={tasks} events={events} progress={buildProgress} showProgress={showBuildBar} open={taskOpen} tab={taskTab} onTab={setTaskTab} onToggle={toggleTaskPanel} onCancel={() => { if (active) void run(() => call('logs.cancelDownload', { taskId: active.id })); }} />
      <div className="bar-r"><AtlasThemeToggle /></div>
    </header>
    <aside className="rail">
      <nav aria-label="主导航">{navItems.filter(item => !item.foot).map((item, index, items) => { const Icon = item.icon; return <div key={item.to}>{index > 0 && items[index - 1].group !== item.group ? <div className="rail-group">{item.group}</div> : index === 0 ? <div className="rail-group">{item.group}</div> : null}<button className={`rail-item ${path === item.to ? 'selected' : ''} ${'planned' in item && item.planned ? 'planned' : ''}`} aria-current={path === item.to ? 'page' : undefined} title={item.label + ('planned' in item && item.planned ? '（不发送）' : '')} aria-label={item.label} onClick={() => void go(item.to)}><Icon size={20} /><span>{item.label}</span></button></div>; })}<div className="rail-foot">{navItems.filter(item => item.foot).map(item => { const Icon = item.icon; return <button key={item.to} className={`rail-item ${path === item.to ? 'selected' : ''}`} aria-current={path === item.to ? 'page' : undefined} title={item.label} aria-label={item.label} onClick={() => void go(item.to)}><Icon size={20} /><span>{item.label}</span></button>; })}</div></nav>
    </aside>
    <main className="stage" data-page={pageId} data-lock="">
    <div className="stage-inner"><div className="page-header page-hd"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{meta.title}</h1>{meta.desc && <p>{meta.desc}</p>}</div><div className="header-actions acts" id="page-actions">{path === '/dhcp' && <span className="tag warn">直连发送 · 中继仅预览</span>}{path === '/dashboard' && <><button type="button" className="btn primary" onClick={() => void go('/collect')}><IconDownload size={16} />开始日志采集</button><button type="button" className="btn" onClick={() => void go('/build')}><IconHammer size={16} />编译与发布</button></>}{path === '/devices' && <><div id="device-group-actions" style={{ display: forgetHeading ? 'none' : 'contents' }} />{forgetHeading === null && <button type="button" className="btn primary" onClick={() => pageAction.current?.()}><IconPlus size={16} />新增设备</button>}</>}{path === '/configs' && <button type="button" className="btn primary" onClick={() => pageAction.current?.()}><IconPlus size={16} />新增配置</button>}{path === '/tasks' && active && <button type="button" className="btn danger" onClick={() => void run(() => call('logs.cancelDownload', { taskId: active.id }))}><IconList size={16} />取消当前任务</button>}</div></div>
 <div hidden={path !== '/dashboard'} className="stage-page">
  <div className="kpi-row"><div className="kpi"><div className="label">设备总数</div><div className="value">{devices.length}</div></div><div className="kpi"><div className="label">已记录指纹</div><div className="value">{devices.filter(d => d.fingerprint?.trim()).length}<span> / {devices.length}</span></div><div className="foot">需连接设备后确认</div></div><div className="kpi"><div className="label">配置文件</div><div className="value">{view?.files.length ?? 0}</div></div><div className="kpi"><div className="label">任务状态</div><div className="value">{active ? '运行中' : '空闲'}</div></div></div>
  <div className="home-cols home-compact"><section className="surface"><header className="surface-hd"><h3>开始前的准备</h3></header><div className="surface-body"><div className="quick-rows"><button type="button" className="quick" onClick={() => void go('/devices')}><div className="qicon"><IconShield size={21} /></div><span><strong>检查设备与 SSH</strong><small>核对连接、主机指纹与公钥</small></span><IconChevronRight size={15} /></button><button type="button" className="quick" onClick={() => void go('/configs')}><div className="qicon"><IconDoc size={21} /></div><span><strong>维护配置文件</strong><small>选择类型并编辑相应 YAML</small></span><IconChevronRight size={15} /></button></div><div style={{ marginTop: 15 }} className="notice neutral"><IconInfo size={15} /> 一次只能执行一项任务，运行期间不能启动其他任务。</div></div></section>
  <section className="surface"><header className="surface-hd"><h3>设备概况</h3></header>{devices.length ? <div style={{ overflow: 'auto' }}><table className="data-table"><thead><tr><th>设备</th><th>地址</th><th>状态</th></tr></thead><tbody>{devices.map(d => { const state = statuses[d.id]?.state; const label = state === 'ready' ? '已连接' : state === 'untrusted' ? '待信任' : state === 'error' ? '连接失败' : state === 'needs_setup' ? '待装公钥' : autoChecks[d.id]?.checking ? '检测中' : '未检测'; return <tr className="pickable" key={d.id} onClick={() => void go('/devices')}><td><strong>{d.id}</strong><div className="muted tiny mono">{d.user || 'root'}</div></td><td className="mono">{d.host}</td><td><span className={`tag ${state === 'ready' ? 'ok' : state === 'error' ? 'danger' : 'warn'}`}>{label}</span></td></tr>; })}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><IconMonitor size={28} /></div><h3>还没有设备</h3><p>请先在设备库登记一台设备。</p></div>}</section></div>
  <details className="surface home-activity"><summary><strong>本次会话活动</strong><span className="muted tiny">{events.length ? `${events.length} 条` : '暂无事件'}</span></summary><div className="surface-body">{events.length ? <div className="info-stack">{[...events].slice(-5).reverse().map(event => <div className="info-item" key={event.eventId}><span>{event.timestamp}</span><strong>{String(event.payload.message || event.type)}</strong></div>)}</div> : <div className="inline-flex" style={{ padding: '10px 0', color: 'var(--muted)' }}><IconClock size={19} /> 暂无会话事件。开始日志采集或编译发布后，会显示在这里。</div>}</div></details>
 </div>
 <div hidden={path !== '/collect'} className="stage-page"><CollectWorkbench nodes={nodes} statuses={statuses} view={view} devices={devices} enabled={!!ready && !active && !busy} active={active} pageActive={path === '/collect'} run={run} start={start} selectConfig={async name => { await mutate('config.open', { name }); }} saveConfig={async config => mutate('config.save', { config })} createConfig={async (prefix, config) => mutate('config.create', { prefix, role: 'logger', config })} renameConfig={async (name, prefix) => mutate('config.rename', { name, prefix })} deleteConfig={async name => mutate('config.delete', { name })} setDefaultConfig={async name => mutate('config.setDefault', { name })} importConfig={async () => { const picked = await chooseConfig(); if (picked) await mutate('config.import', { path: picked }); }} ask={(title, message, actions) => ask({ title, message, actions })} bindGuard={guard => { collectGuard.current = guard; }} probeNode={async alias => {
            const r = await call<Status[]>('ssh.check', { aliases: [alias] });
            setStatuses(old => ({ ...old, ...Object.fromEntries(r.map(s => [s.alias, s])) }));
            const one = r.find(item => item.alias === alias) || r[0];
            if (!one) return;
            if (one.state === 'untrusted') {
              if (!one.fingerprint) throw Error('没有待确认的服务器指纹，请重新检测连接');
              const choice = await ask({ title: '首次连接 · 确认服务器指纹', message: `${alias}\n待确认指纹\n${one.fingerprint}`, actions: [{ value: 'later', label: '暂不信任' }, { value: 'trust', label: '确认指纹并信任', kind: 'primary' }] });
              if (choice !== 'trust') return;
              const trusted = await call<Status>('ssh.trustHost', { alias, fingerprint: one.fingerprint });
              setStatuses(old => ({ ...old, [trusted.alias || alias]: trusted }));
              setNotice(`${alias} 已信任`);
              return;
            }
            if (one.state === 'error') throw Error(one.message || '连接失败');
            if (one.state === 'needs_setup') setNotice(one.message || '公钥尚未安装');
            else setNotice(`${alias} 连接检查通过`);
          }} installNodeKey={async alias => {
            const password = await requestPassword();
            if (password === null) return;
            const status = await call<Status>('ssh.installKey', { alias, password });
            setStatuses(old => ({ ...old, [status.alias || alias]: status }));
            if (status.state === 'error') throw Error(status.message || '安装公钥失败');
            setNotice(`${alias} 公钥已安装`);
          }} saveDevices={async next => { await call('devices.save', { devices: next }); await refreshDevices(); }} /></div>
 <div className="stage-page" hidden={path !== '/configs'}><ConfigHub ask={ask} navigationGuard={configNavigationGuard} available={!!ready} view={view} devices={devices} locked={!!active || !!busy || !ready} dirty={dirty} setDirty={setDirty} run={run} mutate={mutate} notice={setNotice} error={setError} bindAction={pageAction} active={path === '/configs'} /></div>
 <div className="stage-page" hidden={path !== '/devices'}><Devices devices={devices} autoChecks={autoChecks} view={view} navigate={go} locked={!!active || !!busy || !ready} taskRunning={!!active} run={run} refresh={refreshDevices} bindAction={pageAction} active={path === '/devices'} ask={ask} pendingForget={pendingForget} onPendingForget={clearPendingForget} onForgetHeading={reportForgetHeading} /></div>
 <div className="stage-page" hidden={path !== '/build'}><BuildWorkbench available={!!ready?.capabilities.features.buildDeploy} devices={devices} enabled={!!ready?.capabilities.features.buildDeploy && !active && !busy} run={run} start={start} confirm={async message => await ask({ title: '确认真实远程操作', message, actions: [{ value: 'cancel', label: '取消' }, { value: 'confirm', label: '确认执行', kind: 'primary' }] }) === 'confirm'} ask={(title, message, actions) => ask({ title, message, actions })} bindGuard={guard => { buildGuard.current = guard; }} createConfig={() => void go('/configs', { create: 'build' })} /></div>
 <div className="stage-page" hidden={path !== '/api'}><ApiTestPage devices={devices} ask={ask} notice={setNotice} error={setError} markDirty={setDirty} navigationGuard={apiNavigationGuard} openDevices={() => void go('/devices')} /></div>
 <div className="stage-page" hidden={path !== '/canvas'}><CanvasPreviewPage /></div>
 <div className="stage-page" hidden={path !== '/sync'}><Sync devices={devices} run={run} /></div>
 <div className="stage-page" hidden={path !== '/dhcp'}><Dhcp devices={devices} /></div>
 <div className="stage-page" hidden={path !== '/tasks'}><TaskBoard tasks={tasks} active={active} events={events} cancel={id => void run(() => call('logs.cancelDownload', { taskId: id }))} openLog={() => { setTaskOpen(true); setTaskTab('current'); }} go={to => void go(to)} /></div>
 <div className="stage-page" hidden={path !== '/files'}><section className="surface"><div className="empty-state" style={{ padding: '90px 24px' }}><div className="empty-icon"><IconFolder size={31} /></div><h3>远端目录功能暂不可用</h3><p>你仍可以使用日志采集和编译发布功能处理指定文件。</p><button type="button" className="btn primary" onClick={() => void go('/devices')}><IconMonitor size={16} />打开设备库</button></div></section></div>
 <div className="stage-page" hidden={path !== '/settings'}><div className="v10 v10-page"><div className="grid g2 fill">
  <section className="panel"><header className="panel-hd"><div><h2>外观</h2></div></header><div className="panel-bd"><div className="stack"><div className="field"><span>主题</span><ThemeSwitch /></div><div className="field"><span>文字缩放</span><div className="seg" role="group" aria-label="文字缩放">{textScaleStops.map(step => <button key={step} type="button" className={textScale === step ? 'on' : ''} aria-pressed={textScale === step} onClick={() => { setTextScale(step); localStorage.setItem('logsTool.scale', String(step)); }}>{step}%</button>)}</div></div><p className="hint">偏好保存在本机 localStorage。</p></div></div></section>
  <section className="panel"><header className="panel-hd"><div><h2>本机路径</h2></div></header><div className="panel-bd"><div className="stack"><div className="kv"><div><span>执行目录</span><b className="mono">{ready?.execDir || '尚未连接'}</b></div><div><span>默认采集规则</span><b>{view?.defaultName ? view.defaultName.replace(/\.ya?ml$/i, '').replace(/\.(log|logger)$/i, '') : '—'}</b></div><div><span>SSH 数据目录</span><b className="mono">{ready?.sshDataDir || '—'}</b></div><div><span>后端版本</span><b>{ready?.capabilities.backendVersion || '—'}</b></div></div><div className="note warn">SSH 数据目录包含 known_hosts——真正的信任存储。设备页的「已记录指纹」只是操作员曾接受的记录，不等于信任。</div><p className="hint">只读。</p></div></div></section>
</div></div></div>
    </div></main><ActivityPanel active={active} tasks={tasks} events={events} progress={buildProgress} showProgress={showBuildBar} open={taskOpen} tab={taskTab} onTab={setTaskTab} onToggle={toggleTaskPanel} onCancel={() => { if (active) void run(() => call('logs.cancelDownload', { taskId: active.id })); }} />{notice && <div className="toast-region"><div className="toast" role="status">{notice.message}<button aria-label="关闭提示" onClick={() => updateNotice(undefined)}>×</button></div></div>}{dialog}{errors.length > 0 && <AppDialog options={{ title: '操作失败', message: errors.join('\n'), error: true, actions: [{ value: 'close', label: '关闭', kind: 'primary' }, ...(!ready ? [{ value: 'retry', label: '重试连接' }] : [])] }} onFinish={value => { setErrors([]); if (value === 'retry') void boot(); }} />}</div></FeedbackContext.Provider></MotionConfig></ReducedMotionContext.Provider>;
}
function assertEditorsValid() {
  if (document.querySelector('textarea[aria-invalid="true"]')) throw Error('请先修正配置 JSON 格式');
}
function requestPassword(): Promise<string | null> {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'app-dialog password-dialog';
    dialog.setAttribute('aria-label', '安装 SSH 公钥');
    const form = document.createElement('form');
    const title = document.createElement('h2');
    title.textContent = '安装 SSH 公钥';
    const label = document.createElement('label');
    label.textContent = '本次连接密码';
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'current-password';
    input.required = true;
    label.append(input);
    const note = document.createElement('p');
    note.textContent = '密码仅用于本次连接，不保存到配置或日志。';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消';
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'primary';
    submit.textContent = '安装公钥';
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      input.value = '';
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    cancel.onclick = () => finish(null);
    dialog.oncancel = e => {
      e.preventDefault();
      finish(null);
    };
    form.onsubmit = e => {
      e.preventDefault();
      finish(input.value);
    };
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    actions.append(cancel, submit);
    form.append(title, label, note, actions);
    dialog.append(form);
    (document.querySelector('.app.atlas') || document.body).append(dialog);
    dialog.showModal();
    input.focus();
  });
}
function StatusLabel({
  value
}: {
  value?: Status;
}) {
  return <span className={`badge ${value?.state === 'ready' ? 'ok' : ''}`} title={value?.message}>{({
      ready: '连接正常',
      untrusted: '待核对指纹',
      needs_setup: '待安装公钥',
      error: '连接失败'
    } as Record<string, string>)[value?.state || ''] || '尚未检测'}</span>;
}
function taskLabel(status: string) {
  return ({ running: '进行中', succeeded: '完成', failed: '失败', cancelled: '已取消' } as Record<string, string>)[status] || status;
}
function TaskResultText({ message }: { message: string }) {
  const full = message.trim();
  const preview = full.replace(/\s+/g, ' ');
  const anchor = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [clipped, setClipped] = useState(false);
  const [tip, setTip] = useState<{ top: number; left: number; maxWidth: number; above: boolean } | null>(null);
  useEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    let cancelFont = false;
    document.fonts?.ready.then(() => { if (!cancelFont) measure(); }).catch(() => {});
    return () => {
      cancelFont = true;
      observer.disconnect();
    };
  }, [preview]);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    if (!tip) return;
    const close = () => setTip(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [tip]);
  const open = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    const el = anchor.current;
    if (!el || !clipped) return;
    const rect = el.getBoundingClientRect();
    const maxWidth = Math.min(440, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - maxWidth - 12));
    const above = rect.top > 120;
    setTip({ top: above ? rect.top - 8 : rect.bottom + 8, left, maxWidth, above });
  };
  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setTip(null), 120);
  };
  return <>
    <span ref={anchor} className="task-result-text" tabIndex={clipped ? 0 : undefined} aria-label={clipped ? full : undefined} onMouseEnter={open} onMouseLeave={scheduleClose} onFocus={open} onBlur={scheduleClose}>{preview || '—'}</span>
    {tip && createPortal(<div role="tooltip" className={`task-result-tip${tip.above ? ' above' : ''}`} style={{ top: tip.top, left: tip.left, maxWidth: tip.maxWidth }} onMouseEnter={open} onMouseLeave={scheduleClose}>{full}</div>, document.body)}
  </>;
}
function TaskBoard({ tasks, active, events, cancel, openLog, go }: {
  tasks: Task[];
  active?: Task;
  events: Event[];
  cancel: (id: string) => void;
  openLog: () => void;
  go: (to: string) => void;
}) {
  const history = tasks.filter(task => task.id !== active?.id);
  return <div className="content-grid"><section className="surface"><header className="surface-hd"><h3>当前任务</h3><span className={`tag ${active ? 'warn' : ''}`}>{active ? '进行中' : '空闲'}</span></header><div className="surface-body">{active ? <><div className="session-box"><div><strong>{active.kind}</strong><div className="muted sm-text" style={{ marginTop: 5 }}>{active.message || active.id}</div><div className="muted tiny">开始 {active.started}</div></div><IconClock size={25} /></div><div className="v-gap" /><div className="task-log-access"><div><strong>执行日志</strong><p className="muted tiny" style={{ margin: '4px 0 0' }}>{events.length} 条执行事件，可在窗口底部查看完整内容</p></div><button type="button" className="btn sm" onClick={openLog}><IconTerminal size={14} />查看日志</button></div><div className="v-gap" /><button type="button" className="btn danger" onClick={() => cancel(active.id)}>取消当前任务</button></> : <div className="empty-state"><div className="empty-icon"><IconList size={30} /></div><h3>没有进行中的任务</h3><p>日志采集与编译发布一次只能运行一项。</p><div className="inline-flex" style={{ justifyContent: 'center' }}><button type="button" className="btn" onClick={() => go('/collect')}><IconDownload size={15} />日志采集</button><button type="button" className="btn primary" onClick={() => go('/build')}><IconHammer size={15} />编译发布</button></div></div>}</div></section>
  <section className="surface"><header className="surface-hd"><h3>本次会话记录</h3><span className="tag">{history.length} 条完成记录</span></header><div className="surface-body">{history.length ? <table className="data-table task-history"><thead><tr><th>任务</th><th>类型</th><th>时间</th><th>状态</th><th>结果</th></tr></thead><tbody>{[...history].reverse().map(task => <tr key={task.id}><td className="mono">{task.id.slice(0, 12)}</td><td>{task.kind}</td><td>{task.started}</td><td><span className={`tag ${task.status === 'succeeded' ? 'ok' : task.status === 'failed' ? 'danger' : ''}`}>{taskLabel(task.status)}</span></td><td className="task-result"><TaskResultText message={task.message || ''} /></td></tr>)}</tbody></table> : <div className="session-empty"><div className="empty-icon"><IconList size={24} /></div><strong>本次还没有任务记录</strong><small>完成一次日志采集或编译发布后，可在这里查看本次会话的结果。</small></div>}</div></section></div>;
}
function PathInput({
  value,
  onChange
}: {
  value?: string;
  onChange?: (s: string) => void;
}) {
  const feedback = useContext(FeedbackContext);
  const [local, setLocal] = useState('');
  return <div className="input-action"><input aria-label="本地路径" value={value ?? local} onChange={e => {
      setLocal(e.target.value);
      onChange?.(e.target.value);
    }} /><button onClick={() => void chooseDirectory().then(p => {
      if (p) {
        setLocal(p);
        onChange?.(p);
      }
    }).catch(e => feedback.error(String(e)))}>浏览</button></div>;
}
type Run = <T>(fn: () => Promise<T>) => Promise<T | undefined>;
const configGroups = [
  { id: 'log', label: '日志收集', role: 'logger' },
  { id: 'sync', label: '文件同步', role: 'sync' },
  { id: 'build', label: '编译与发布', role: 'build' },
  { id: 'dhcp', label: 'DHCP报文模拟', role: 'dhcp' }
] as const;
function configGroup(name: string) {
  const suffix = name.replace(/\.ya?ml$/i, '').split('.').pop();
  if (suffix === 'sync' || suffix === 'dhcp') return suffix;
  if (['build', 'builder', 'server'].includes(suffix || '')) return 'build';
  return 'log';
}
function configName(name: string) {
  return name.replace(/\.ya?ml$/i, '').replace(/\.(log|logger|sync|build|builder|server|dhcp)$/, '');
}
function ConfigHub({ notice, error, bindAction, active, ...props }: { notice: (s: string) => void; error: (s: string) => void } & Omit<Parameters<typeof Configs>[0], 'category' | 'createKey' | 'consumeCreate'>) {
  const [category, setCategory] = useState<'log' | 'build' | 'sync' | 'dhcp'>('log');
  const location = useLocation();
  // Other pages open a new build draft by navigating here with { create: 'build' }; each navigation is handled once.
  const createKey = (location.state as { create?: string } | null)?.create === 'build' ? location.key : '';
  const handledCreate = useRef(new Set<string>());
  const consumeCreate = () => {
    if (!createKey || handledCreate.current.has(createKey)) return false;
    handledCreate.current.add(createKey);
    return true;
  };
  useEffect(() => { if (createKey && !handledCreate.current.has(createKey)) setCategory('build'); }, [createKey]);
  const change = async (next: typeof category) => {
    if (next === category) return;
    if (props.navigationGuard.current && !await props.navigationGuard.current()) return;
    props.setDirty(false);
    setCategory(next);
  };
  const confirm = async (message: string) => await props.ask({ title: '请确认', message, actions: [{ value: 'cancel', label: '取消' }, { value: 'confirm', label: '确认', kind: 'primary' }] }) === 'confirm';
  return <><div className="focusbar config-type-toolbar"><div className="inline-flex"><label className="muted sm-text" htmlFor="config-type-select">配置类型</label><select id="config-type-select" className="textinput" style={{ width: 'min(340px,55vw)' }} aria-label="配置类型" value={category} onChange={e => void change(e.target.value as typeof category)}>{configGroups.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div><span className="muted tiny">{category === 'sync' || category === 'dhcp' ? '仅草稿' : '可编辑'}</span></div>
    {category === 'log' || category === 'build' ? <Configs key={category} category={category} {...props} bindAction={bindAction} active={active} createKey={category === 'build' ? createKey : ''} consumeCreate={consumeCreate} /> : <LocalConfigs key={category} kind={category} devices={props.devices} disabled={props.locked} onDirty={props.setDirty} notify={notice} fail={error} confirm={confirm} navigationGuard={props.navigationGuard} bindAction={bindAction} pageActive={active} />}
  </>;
}
function Configs({ available, view, devices, locked, dirty, setDirty, run, mutate, ask, navigationGuard, category, bindAction, active, createKey, consumeCreate }: {
  available: boolean;
  view?: View;
  devices: Device[];
  locked: boolean;
  dirty: boolean;
  setDirty: (v: boolean) => void;
  run: Run;
  mutate: (m: string, p?: unknown) => Promise<unknown>;
  ask: (options: DialogOptions) => Promise<string>;
  navigationGuard: ConfigNavigationGuard;
  category: 'log' | 'build';
  bindAction: { current: (() => void) | null };
  active: boolean;
  createKey: string;
  consumeCreate: () => boolean;
}) {
  const registry = useRegistry(view);
  const [draft, setDraft] = useState<Config>();
  const [editorRevision, setEditorRevision] = useState(0);
  const [selectedName, setSelectedName] = useState('');
  const [newEntry, setNewEntry] = useState<{ prefix: string; group: string }>();
  const [profile, setProfile] = useState<Profile>();
  const savedProfile = useRef<Profile | undefined>(undefined);
  const savedLog = useRef<Config | undefined>(undefined);
  const contentChanged = useRef(false);
  const nameEdited = useRef(false);
  const savePending = useRef<Promise<void> | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<{ name: string; text: string }>();
  const { pathname } = useLocation();
  const renamePending = useRef<Promise<boolean> | null>(null);
  const cancelRename = useRef(false);
  const revealNode = useRef<((index: number) => void) | null>(null);
  const copyConfig = (config?: Config) => config ? { ...structuredClone(config), nodes: (config.nodes || []).map(node => ({ ...structuredClone(node), logs: structuredClone(node.logs || []) })) } : undefined;
  useEffect(() => {
    if (!newEntry && configGroup(view?.name || '') === 'log') { setDraft(copyConfig(view?.config)); savedLog.current = copyConfig(view?.config); }
  }, [view?.config]);
  useEffect(() => { if (!newEntry) setSelectedName(current => current || view?.name || ''); }, [view?.name]);
  const group = newEntry?.group || category;
  const hasSelection = !!newEntry || !!selectedName;
  const isLog = hasSelection && group === 'log';
  const isBuild = hasSelection && group === 'build';
  const edit = (value: Config) => { setDraft(value); contentChanged.current = true; setDirty(true); };
  const expandGroup = (id: string) => setCollapsedGroups(old => old.filter(group => group !== id));
  const save = () => {
    if (savePending.current) return savePending.current;
    const request = (async () => {
    if (isBuild) {
      const source = profile?.builder && typeof profile.builder === 'object' ? profile.builder as Profile : profile;
      const commands = commandsFromFiles(Array.isArray(source?.files) ? source.files as unknown[] : []);
      const unresolved = commands.map(command => ({ command, blanks: commandBlanks(command.command) })).find(item => item.blanks.error || item.blanks.names.length);
      if (unresolved) throw Error(unresolved.blanks.error || `编译命令 ${commandTitle(unresolved.command)} 仍有未填写的空位 ${unresolved.blanks.names.join('、')}`);
    }
    if (isLog && (!draft || draft.nodes.some(n => n.logs.some(l => !l.patterns?.length || l.patterns.some(pattern => !pattern.trim()))))) {
      const nodeIndex = draft?.nodes.findIndex(n => n.logs.some(l => !l.patterns?.length || l.patterns.some(pattern => !pattern.trim()))) ?? -1;
      if (nodeIndex >= 0) revealNode.current?.(nodeIndex);
      throw Error('每个日志类型至少需要一条非空文件匹配规则');
    }
    if (newEntry) {
      const type = configGroups.find(item => item.id === newEntry.group)!;
      const result = await mutate('config.create', { prefix: newEntry.prefix.trim(), role: type.role, ...(isLog ? { config: draft } : { profile: isBuild ? profile : {} }) }) as { name: string; view: View };
      setNewEntry(undefined);
      if (isLog) setDraft(copyConfig(result.view.config));
      setSelectedName(result.name);
      expandGroup(type.id);
      savedProfile.current = profile ? structuredClone(profile) : undefined;
    } else if (isLog) {
      const result = await mutate('config.save', { config: draft }) as { view?: View };
      savedLog.current = copyConfig(result.view?.config || draft);
    } else if (isBuild) {
      await call('profiles.save', { name: selectedName, profile });
      savedProfile.current = profile ? structuredClone(profile) : undefined;
    }
    contentChanged.current = false;
    setDirty(false);
    })();
    savePending.current = request;
    return request.finally(() => { savePending.current = null; });
  };
  const discard = () => {
    setEditorRevision(value => value + 1);
    setDraft(copyConfig(savedLog.current));
    setProfile(savedProfile.current ? structuredClone(savedProfile.current) : undefined);
    if (newEntry) setSelectedName(view?.name || '');
    setNewEntry(undefined);
    contentChanged.current = false;
    setDirty(false);
  };
  const safeSwitch = async () => {
    if (renamePending.current) { if (!await renamePending.current) return false; }
    else if (renaming && renaming.text.trim() !== configName(renaming.name)) return false;
    if (savePending.current) return await run(async () => { await savePending.current; return true; }) === true;
    if (!dirty) return true;
    const choice = await ask({ title: '保存配置修改？', message: '当前配置有尚未保存的修改，请选择是否保存后继续。', actions: [
      { value: 'cancel', label: '继续编辑' }, { value: 'discard', label: '不保存' }, { value: 'save', label: '保存并继续', kind: 'primary' }
    ] });
    if (choice === 'cancel') return false;
    if (choice === 'discard') { discard(); return true; }
    return await run(async () => { await save(); return true; }) === true;
  };
  useEffect(() => {
    navigationGuard.current = safeSwitch;
    return () => { navigationGuard.current = null; };
  });
  const loadSelection = async (name: string) => {
    if (configGroup(name) === 'log') {
      const result = await mutate('config.open', { name }) as { view: View };
      setDraft(copyConfig(result.view.config));
      savedLog.current = copyConfig(result.view.config);
    } else {
      const content = configGroup(name) === 'build' ? (await call<{ profile: Profile }>('profiles.read', { name })).profile : undefined;
      setProfile(content);
      savedProfile.current = content ? structuredClone(content) : undefined;
      setDirty(false);
    }
    setNewEntry(undefined);
    setSelectedName(name);
    contentChanged.current = false;
    expandGroup(configGroup(name));
    setEditorRevision(value => value + 1);
  };
  useEffect(() => {
    if (!available || pathname !== '/configs') return;
    void run(async () => {
      const result = await mutate('config.load', { path: '' }) as { view: View };
      const matching = result.view.files.filter(file => configGroup(file.name) === category);
      const name = matching.some(file => file.name === selectedName) ? selectedName : matching[0]?.name || '';
      if (name && configGroup(name) === 'build') {
        const content = await call<{ profile: Profile }>('profiles.read', { name });
        setProfile(content.profile);
        savedProfile.current = structuredClone(content.profile);
      }
      setNewEntry(undefined);
      setDraft(copyConfig(result.view.config));
      if (configGroup(name) === 'log') savedLog.current = copyConfig(result.view.config);
      setSelectedName(name);
      if (createKey && consumeCreate()) { await startDraft(category); nameEdited.current = false; setDirty(false); }
    });
  }, [available, pathname, category, createKey]);
  const startDraft = async (type: string, prefix?: string) => {
    const item = configGroups.find(group => group.id === type)!;
    const content = await call<{ config?: Config; profile?: Profile }>('config.template', { role: item.role });
    let sequence = 1;
    while (view?.files.some(file => file.name === `config-${sequence}.${item.id}.yaml`)) sequence++;
    setEditorRevision(value => value + 1);
    setNewEntry({ prefix: prefix ?? `config-${sequence}`, group: type });
    setDraft(copyConfig(content.config));
    setProfile(content.profile);
    setSelectedName('');
    contentChanged.current = false;
  };
  const create = () => void (async () => {
    if (!await safeSwitch()) return;
    await run(async () => { await startDraft(category); nameEdited.current = false; setDirty(false); });
  })();
  useEffect(() => {
    if (!active) return;
    bindAction.current = create;
    return () => { bindAction.current = null; };
  });
  const rename = () => {
    if (!renaming || cancelRename.current || renamePending.current) return;
    if (renaming.text.trim() === configName(renaming.name)) { setRenaming(undefined); return; }
    const { name, text } = renaming;
    renamePending.current = run(async () => {
      const result = await mutate('config.rename', { name, prefix: text.trim() }) as { name: string };
      setSelectedName(current => current === name ? result.name : current);
      setRenaming(undefined);
      return true;
    }).then(result => result === true);
    void renamePending.current.finally(() => { renamePending.current = null; });
  };
  const remove = () => void (async () => {
    if (await ask({ title: '删除配置？', message: `确定删除“${configName(selectedName)}”？此操作无法撤销。`, actions: [{ value: 'cancel', label: '取消' }, { value: 'delete', label: '删除配置', kind: 'danger' }] }) !== 'delete') return;
    await run(async () => {
      const result = await mutate('config.delete', { name: selectedName }) as { view: View };
      setSelectedName(result.view.name);
      setProfile(undefined);
      savedProfile.current = undefined;
    });
  })();
  return <div className="two-panel config-workspace">
    <section className="surface config-file-panel">
      <header className="surface-hd"><h3>配置列表</h3><span className="tag">{(view?.files.filter(file => configGroup(file.name) === category) || []).length} 份</span></header>
      <div className="profile-list" role="region" aria-label="配置文件列表" tabIndex={0}>
        {configGroups.filter(item => item.id === category).map(item => {
          const files = view?.files.filter(file => configGroup(file.name) === item.id) || [];
          const expanded = !collapsedGroups.includes(item.id);
          return <section className="config-group" key={item.id}>
            <h3><button className="config-group-toggle" aria-expanded={expanded} aria-controls={`config-group-${item.id}`} aria-label={expanded ? '收起配置列表' : '展开配置列表'} onClick={() => setCollapsedGroups(old => expanded ? [...old, item.id] : old.filter(id => id !== item.id))}><IconChevronRight size={14} /><span>{files.length} 份</span></button></h3>
            <div id={`config-group-${item.id}`} className="rail-list" hidden={!expanded}>
              {files.map(file => <div className="config-file-row" key={file.name}>
                {renaming?.name === file.name ? <input className="config-file-rename" autoFocus aria-label="配置文件名称" value={renaming.text} disabled={locked} onFocus={event => event.target.select()} onChange={event => setRenaming({ name: file.name, text: event.target.value })} onBlur={rename} onKeyDown={event => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') { cancelRename.current = true; setRenaming(undefined); }
                }} /> : <button className={`profile-item ${!newEntry && selectedName === file.name ? 'active' : ''}`} disabled={locked || !!renaming} aria-current={!newEntry && selectedName === file.name} onClick={() => void (async () => { if (!newEntry && file.name === selectedName) return; if (await safeSwitch()) await run(() => loadSelection(file.name)); })()}><div className="profile-label"><strong><IconDoc size={15} /><span className="config-file-title">{configName(file.name)}</span></strong></div>{(category === 'log' ? file.isDefault : registry.defaults.build === (registry.state.diskIds[file.name] || `disk:${file.name}`)) ? <span className="tag ok">默认</span> : null}</button>}
                <button className="btn sm ghost" disabled={locked || !!renaming} aria-label={`重命名 ${configName(file.name)}`} onClick={() => { cancelRename.current = false; setRenaming({ name: file.name, text: configName(file.name) }); }}>编辑</button>
              </div>)}
              {!files.length && <p className="quiet config-group-empty">暂无配置</p>}
            </div>
          </section>;
        })}
      </div>
      <div className="action-foot" style={{ justifyContent: 'flex-end' }}><button className="btn sm" disabled={locked} onClick={() => void (async () => {
        if (!await safeSwitch()) return;
        await run(async () => {
          const path = await chooseConfig();
          if (path) { const result = await mutate('config.import', { path }) as { view: View }; setEditorRevision(value => value + 1); setNewEntry(undefined); setSelectedName(result.view.name); expandGroup('log'); }
        });
      })()}>导入 YAML</button></div>
    </section>
    <section className="surface">
      <header className="surface-hd"><div><h3>{newEntry ? '新建配置' : selectedName ? configName(selectedName) : '配置详情'}</h3><div style={{ marginTop: 7 }} className={`tag ${dirty ? 'warn' : 'ok'}`}>{dirty ? '未保存修改' : '已保存'}</div></div></header>
      <div className="surface-body config-edit-scroll" role="region" aria-label="配置详情" tabIndex={0}>
        {newEntry && <div className="form-grid config-draft-meta"><Field label="配置名称"><input disabled={locked} maxLength={80} value={newEntry.prefix} onChange={event => { nameEdited.current = true; setNewEntry({ ...newEntry, prefix: event.target.value }); setDirty(true); }} /></Field></div>}
        {isLog && draft ? <LogConfigFields key={editorRevision} config={draft} devices={devices} locked={locked} ask={ask} onChange={edit} revealNode={revealNode} /> : isBuild && profile ? <ProfileFields key={editorRevision} profile={profile} devices={devices} locked={locked} server={/\.server\.ya?ml$/.test(selectedName)} onChange={value => { setProfile(value); contentChanged.current = true; setDirty(true); }} /> : hasSelection ? <Empty title="配置格式待补充">暂未定义该类型的配置内容。</Empty> : <Empty title="还没有配置">新建或导入 YAML 配置开始使用。</Empty>}
      </div>
      {hasSelection && <div className="action-foot">
        <span className="muted">{dirty ? '有未保存修改' : '修改保存后在本机配置中生效'}</span>
        <div className="inline-flex">{newEntry ? <button className="btn" disabled={locked} onClick={() => void (async () => { if (await safeSwitch()) discard(); })()}>取消新建</button> : <>
          {isLog && <button className="btn sm" disabled={locked} onClick={() => void run(() => mutate('config.setDefault', { name: selectedName }))}>设为默认</button>}
          {isBuild && <button className="btn sm" disabled={locked} onClick={() => { try { registry.defaultLocal('build', (registry.state.diskIds[selectedName] || `disk:${selectedName}`)); } catch (e) { void run(async () => { throw e; }); } }}>设为默认</button>}
          <button className="btn sm danger" disabled={locked} onClick={remove}>删除</button>
        </>}
        {(newEntry || isLog || isBuild) && <button className="btn primary" disabled={locked || (!newEntry && !dirty)} onClick={() => void run(save)}>保存配置</button>}</div>
      </div>}
    </section>
  </div>;
}
// Dialog edits write through to the draft owned by Configs. Closing the dialog does not save the file.
type NodeOpenRequest = { index: number; nonce: number };

function focusInvalidField(root: ParentNode) {
  const field = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!field) return;
  let parent: HTMLElement | null = field.parentElement;
  while (parent && parent !== root) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  field.focus({ preventScroll: true });
}

function ConfigNodeDialog({ title, summary, onClose, children, commitLabel = '完成', commitNote = '关闭后仍需保存配置', commitDisabled, onCommit }: {
  title: string; summary: string; onClose: () => void; children: ReactNode;
  commitLabel?: string; commitNote?: string; commitDisabled?: boolean; onCommit?: () => Promise<boolean>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement as HTMLElement | null;
    dialog.showModal();
    focusInvalidField(dialog);
    return () => {
      dialog.close();
      requestAnimationFrame(() => {
        if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true });
      });
    };
  }, []);
  const [saving, setSaving] = useState(false);
  const requestClose = () => void (async () => {
    if (saving) return;
    if (!onCommit || commitDisabled) { onClose(); return; }
    setSaving(true);
    const accepted = await onCommit();
    if (!accepted) { setSaving(false); return; }
    onClose();
  })();
  const dialog = <dialog ref={ref} className="app-dialog config-node-dialog" aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    const open = document.querySelectorAll('dialog[open]');
    if (open.length && open[open.length - 1] !== event.currentTarget) return;
    onClose();
  }}>
    <header className="config-node-dialog-head">
      <div><h2 id={titleId}>{title}</h2><p className="config-node-dialog-summary">{summary}</p></div>
      <button type="button" className="config-node-dialog-close" aria-label="关闭" onClick={onClose}>×</button>
    </header>
    <div className="config-node-dialog-body config-node-body">{children}</div>
    <div className="dialog-actions"><span className="config-node-dialog-note">{commitNote}</span><button type="button" className="primary" disabled={commitDisabled || saving} onClick={requestClose}>{commitLabel}</button></div>
  </dialog>;
  // File dialogs open from inside a target dialog. Keep both under .app.atlas so theme styles apply, and keep them siblings so the second modal is not trapped in the first.
  const host = document.querySelector('.app.atlas') ?? document.body;
  return createPortal(dialog, host);
}

function FoldSection({ className, summary, initiallyOpen, children }: {
  className: string; summary: ReactNode; initiallyOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(!!initiallyOpen);
  return <details className={className} open={open} onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{summary}</summary>
    {children}
  </details>;
}

function ConfigNodeList({ nodes, openRequest, locked, confirmRemove, onRemove, children, locateLabel = '快速定位节点', locatePlaceholder = '搜索节点名称、设备或主机…', emptyLabel = '没有匹配的节点。', removeNoun = '节点', commitLabel, commitNote, commitBlocked, onCommit }: {
  nodes: { title: string; summary: string }[];
  openRequest?: NodeOpenRequest | null;
  locked?: boolean;
  confirmRemove?: (index: number) => Promise<boolean>;
  onRemove: (index: number) => void;
  children: (index: number, forget: () => void) => ReactNode;
  locateLabel?: string;
  locatePlaceholder?: string;
  emptyLabel?: string;
  removeNoun?: string;
  commitLabel?: string;
  commitNote?: string;
  commitBlocked?: (index: number) => boolean;
  onCommit?: (index: number) => Promise<boolean>;
}) {
  const id = useId();
  const keys = useRef<number[]>(nodes.map((_, i) => i));
  const sequence = useRef(nodes.length);
  // Keys are UI-only and are explicitly removed alongside their draft nodes.
  while (keys.current.length < nodes.length) keys.current.push(sequence.current++);
  keys.current.length = nodes.length;
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [session, setSession] = useState(0);
  const seenNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || openRequest.nonce === seenNonce.current) return;
    seenNonce.current = openRequest.nonce;
    if (openRequest.index >= 0 && openRequest.index < nodes.length) {
      setEditing(openRequest.index);
      setSession(openRequest.nonce);
    }
  }, [openRequest, nodes.length]);
  const needle = query.trim().toLocaleLowerCase();
  const visible = nodes.map((node, index) => ({ ...node, index })).filter(node => !needle || `${node.title} ${node.summary}`.toLocaleLowerCase().includes(needle));
  const current = editing != null ? nodes[editing] : undefined;
  const openNode = (index: number) => { setEditing(index); setSession(value => value + 1); };
  const removeNode = (index: number) => void (async () => {
    if (confirmRemove && !await confirmRemove(index)) return;
    keys.current.splice(index, 1);
    setEditing(current => current == null ? null : current === index ? null : current > index ? current - 1 : current);
    onRemove(index);
  })();
  return <div className="config-node-list">
    <div className="config-node-locator" hidden={!nodes.length}>
      <Field label={locateLabel}><input type="search" value={query} placeholder={locatePlaceholder} onChange={event => setQuery(event.target.value)} /></Field>
    </div>
    {visible.map(node => <div className="config-node-row" key={keys.current[node.index]}>
      <button type="button" className="config-node-open" aria-haspopup="dialog" aria-label={`配置 ${node.title}`} onClick={() => openNode(node.index)}>
        <span className="config-node-copy"><strong title={node.title}>{node.title}</strong><small title={node.summary}>{node.summary}</small></span>
      </button>
      <button type="button" className="config-node-action danger" disabled={locked} aria-label={`删除${removeNoun} ${node.title}`} onClick={() => removeNode(node.index)}>删除</button>
      <button type="button" className="config-node-action" aria-haspopup="dialog" onClick={() => openNode(node.index)}>配置</button>
    </div>)}
    {!!nodes.length && !visible.length && <p className="quiet" role="status">{emptyLabel}</p>}
    {current && editing != null && <ConfigNodeDialog key={`${id}-${keys.current[editing]}-${session}`} title={current.title} summary={current.summary} commitLabel={commitLabel} commitNote={commitNote} commitDisabled={locked || !!commitBlocked?.(editing)} onCommit={onCommit ? () => onCommit(editing) : undefined} onClose={() => setEditing(null)}>
      {children(editing, () => { keys.current.splice(editing, 1); setEditing(null); })}
    </ConfigNodeDialog>}
  </div>;
}

function LogConfigFields({ config, devices, locked, ask, onChange, revealNode }: {
  config: Config; devices: Device[]; locked: boolean; ask: (options: DialogOptions) => Promise<string>; onChange: (config: Config) => void;
  revealNode: { current: ((index: number) => void) | null };
}) {
  const errorId = useId();
  const nonce = useRef(0);
  const [openRequest, setOpenRequest] = useState<NodeOpenRequest | null>(null);
  const requestOpen = (index: number) => setOpenRequest({ index, nonce: ++nonce.current });
  useEffect(() => {
    revealNode.current = requestOpen;
    return () => { revealNode.current = null; };
  });
  const update = (index: number, patch: Partial<Config['nodes'][number]>) => onChange({ ...config, nodes: config.nodes.map((node, i) => i === index ? { ...node, ...patch } : node) });
  return <>
    <section className="config-defaults"><h3>全局默认设置</h3><div className="form-grid">
      <Field label="默认日志目录"><input disabled={locked} value={config.remoteLogDir} onChange={event => onChange({ ...config, remoteLogDir: event.target.value })} /></Field>
      <Field label="默认输出目录"><input disabled={locked} value={config.outputDir || ''} onChange={event => onChange({ ...config, outputDir: event.target.value })} /></Field>
    </div></section>
    <ConfigNodeList locked={locked} openRequest={openRequest} confirmRemove={async () => await ask({ title: '删除节点？', message: '此修改将在保存配置后生效。', actions: [{ value: 'cancel', label: '取消' }, { value: 'delete', label: '删除节点', kind: 'danger' }] }) === 'delete'} onRemove={index => onChange({ ...config, nodes: config.nodes.filter((_, i) => i !== index) })} nodes={config.nodes.map((node, index) => ({ title: node.alias || `未命名节点 ${index + 1}`, summary: `${node.device || '未选择设备'} · ${node.host || '未配置主机'} · ${node.logs.length} 个日志类型 · ${node.remoteLogDir || config.remoteLogDir || '未配置目录'}` }))}>
      {(index, forget) => {
        const node = config.nodes[index];
        const change = (patch: Partial<typeof node>) => update(index, patch);
        return <>
          <h4>节点基础信息</h4><div className="form-grid">
            <Field label="节点别名"><input disabled={locked} value={node.alias} onChange={event => change({ alias: event.target.value })} /></Field>
            <div className="field"><span>设备名称</span><DeviceCascade devices={devices} locked={locked} deviceLabel="设备名称" value={node.device || ''} onChange={id => {
              const device = devices.find(item => item.id === id);
              if (device) change({ device: device.id, host: device.host, port: device.port, user: device.user });
              else change({ device: '' });
            }} /></div>
            <Field label="远端日志路径"><input disabled={locked} value={node.remoteLogDir || ''} onChange={event => change({ remoteLogDir: event.target.value })} /></Field>
          </div>
          <details className="config-more"><summary>更多节点设置 · 时区：{node.timezone || '未设置'}</summary><Field label="时区"><input disabled={locked} value={node.timezone} onChange={event => change({ timezone: event.target.value })} /></Field></details>
          <h4>日志类型 · {node.logs.length}</h4>
          {node.logs.map((log, fileIndex) => {
            const changeLog = (patch: Partial<typeof log>) => change({ logs: node.logs.map((item, i) => i === fileIndex ? { ...item, ...patch } : item) });
            const invalid = !log.patterns?.length || log.patterns.some(pattern => !pattern.trim());
            return <FoldSection className="config-file-group v65-file-fold" key={fileIndex} initiallyOpen={fileIndex === 0 || invalid} summary={`${log.type || `未命名日志类型 ${fileIndex + 1}`} · ${log.patterns?.length || 0} 条匹配规则`}>
              <div className="form-grid"><Field label="类型名"><input disabled={locked} value={log.type} onChange={event => changeLog({ type: event.target.value })} /></Field><Field label="目录"><input disabled={locked} value={log.directory} onChange={event => changeLog({ directory: event.target.value })} /></Field></div>
              <Field label="文件匹配规则（每行一条）"><textarea disabled={locked} rows={3} aria-invalid={invalid} aria-describedby={invalid ? `${errorId}-${index}-${fileIndex}` : undefined} value={(log.patterns || []).join('\n')} onChange={event => changeLog({ patterns: event.target.value.split('\n') })} /></Field>
              {invalid && <p id={`${errorId}-${index}-${fileIndex}`} className="config-field-error">每个日志类型至少需要一条非空文件匹配规则</p>}
              <button className="danger" disabled={locked} onClick={() => change({ logs: node.logs.filter((_, i) => i !== fileIndex) })}>删除类型</button>
            </FoldSection>;
          })}
          <div className="config-node-actions"><button disabled={locked} onClick={() => change({ logs: [...node.logs, { type: '', directory: node.remoteLogDir || config.remoteLogDir, patterns: ['*.log'], timestampRegex: '', timestampLayout: '' }] })}>添加文件类型</button>
            <button className="danger" disabled={locked} onClick={() => void (async () => {
              if (await ask({ title: '删除节点？', message: '此修改将在保存配置后生效。', actions: [{ value: 'cancel', label: '取消' }, { value: 'delete', label: '删除节点', kind: 'danger' }] }) !== 'delete') return;
              forget();
              onChange({ ...config, nodes: config.nodes.filter((_, i) => i !== index) });
            })()}>删除节点</button></div>
        </>;
      }}
    </ConfigNodeList>
    {!config.nodes.length && <p className="quiet">暂无节点，添加节点开始配置。</p>}
    <button disabled={locked} onClick={() => {
      const device = devices[0];
      const index = config.nodes.length;
      onChange({ ...config, nodes: [...config.nodes, { alias: `node-${config.nodes.length + 1}`, host: device?.host || '', port: device?.port || 22, user: 'root', timezone: 'Asia/Shanghai', device: device?.id || '', remoteLogDir: config.remoteLogDir, logs: defaultNodeLogs(config.remoteLogDir) }] });
      requestOpen(index);
    }}>＋ 添加节点</button>
  </>;
}

type PublishFileDraft = { name: string; stage: string; path: string; backupPath?: string; restart?: boolean };
function ProfileFields({ profile, devices, locked, server, onChange }: { profile: Profile; devices: Device[]; locked: boolean; server: boolean; onChange: (p: Profile) => void }) {
  if (profile.builder && profile.server) {
    const builder = profile.builder as Profile;
    return <><h3>编译参数</h3><ProfileFields profile={builder} devices={devices} locked={locked} server={false} onChange={value => onChange({ ...profile, builder: value })} />
      <h3>发布目标</h3><PublishFields profile={profile.server as Profile} files={builder.files} devices={devices} locked={locked} onChange={value => onChange({ ...profile, server: value })} /></>;
  }
  if (server) return <PublishFields profile={profile} devices={devices} locked={locked} onChange={onChange} />;
  return <><div className="form-grid"><div className="field"><span>编译设备</span><DeviceCascade devices={devices} locked={locked} deviceLabel="编译设备" value={String(profile.device || '')} onChange={id => onChange({ ...profile, device: id })} /></div><Field label="项目路径"><input disabled={locked} value={String(profile.projectPath || '')} onChange={e => onChange({ ...profile, projectPath: e.target.value })} /></Field><Field label="代码分支"><input disabled={locked} value={String(profile.branch || '')} onChange={e => onChange({ ...profile, branch: e.target.value })} /></Field></div>
    <h3>编译命令</h3><BuildFileFields profile={profile} locked={locked} onChange={onChange} /></>;
}
function BuildFileFields({ profile, locked, onChange }: { profile: Profile; locked: boolean; onChange: (profile: Profile) => void }) {
  const commands = commandsFromFiles(profile.files as unknown[] | undefined);
  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  const nonce = useRef(0);
  const [openRequest, setOpenRequest] = useState<NodeOpenRequest | null>(null);
  const [confirming, setConfirming] = useState<{ index: number; command: BuildCommandDraft; resolve: (accepted: boolean) => void } | null>(null);
  const replace = (next: BuildCommandDraft[]) => onChange({ ...profile, files: filesFromCommands(next) });
  const confirmSave = (index: number) => {
    if (confirming) return Promise.resolve(false);
    const command = commandsRef.current[index];
    if (!command || commandDraftError(command, commandsRef.current.filter((_, i) => i !== index))) return Promise.resolve(false);
    return new Promise<boolean>(resolve => setConfirming({ index, command, resolve }));
  };
  const finishConfirm = (accepted: boolean, command?: string) => {
    const current = confirming;
    if (!current) return;
    if (accepted) {
      const nextCommand = command ?? '';
      const currentCommands = commandsRef.current;
      if ((currentCommands[current.index]?.command || '') !== nextCommand) {
        replace(currentCommands.map((item, i) => i === current.index ? { ...item, command: nextCommand } : item));
      }
    }
    current.resolve(accepted);
    setConfirming(null);
  };
  return <>
    {!commands.length && <p className="quiet">暂无编译命令。</p>}
    <ConfigNodeList locked={locked} openRequest={openRequest} commitLabel="保存" commitNote="确认后写入当前草稿，仍需保存配置" commitBlocked={index => { const command = commands[index]; return !command || !!commandDraftError(command, commands.filter((_, i) => i !== index)); }} onCommit={confirmSave} locateLabel="快速定位编译命令" locatePlaceholder="搜索产物名称、编译目录或命令…" emptyLabel="没有匹配的编译命令。" removeNoun="编译命令" onRemove={index => replace(commands.filter((_, i) => i !== index))} nodes={commands.map((command, index) => ({ title: commandTitle(command, index), summary: commandSummary(command) }))}>
      {(index, forget) => {
        const command = commands[index];
        if (!command) return null;
        const draftError = commandDraftError(command, commands.filter((_, i) => i !== index));
        const change = (patch: Partial<BuildCommandDraft>) => replace(commands.map((item, i) => i === index ? { ...item, ...patch } : item));
        const changeOutput = (outputIndex: number, patch: Partial<BuildCommandDraft['outputs'][number]>) => change({ outputs: command.outputs.map((item, i) => i === outputIndex ? { ...item, ...patch } : item) });
        return <>
          <Field label="编译命令"><input disabled={locked} value={command.command} placeholder="可留空，空位写成 {{名称}}" onChange={event => change({ command: event.target.value })} /></Field>
          <Field label="命令执行目录"><input disabled={locked} value={command.workDir} placeholder="留空时，单产物用编译目录，多产物用项目路径" onChange={event => change({ workDir: event.target.value })} /></Field>
          <p className="quiet">同一条命令的产物只编译一次。命令可以留空，空位写成 {'{{名称}}'}，保存时在确认框里填写。</p>
          {command.outputs.map((output, outputIndex) => <div className="form-grid" key={outputIndex}>
            <Field label="文件名称(编译结果文件名称)"><input disabled={locked} value={output.name} onChange={event => changeOutput(outputIndex, { name: event.target.value })} /></Field>
            <Field label="编译目录"><input disabled={locked} value={output.path} onChange={event => changeOutput(outputIndex, { path: event.target.value })} /></Field>
            <div className="config-node-actions"><button type="button" className="danger" disabled={locked || command.outputs.length === 1} onClick={() => change({ outputs: command.outputs.filter((_, i) => i !== outputIndex) })}>删除产物</button></div>
          </div>)}
          {draftError && <p className="config-field-error" role="alert">{draftError}</p>}
          <div className="config-node-actions">
            <button type="button" disabled={locked} onClick={() => change({ outputs: [...command.outputs, { name: '', path: '' }] })}>添加产物</button>
            <button type="button" className="danger" disabled={locked} onClick={() => { forget(); replace(commands.filter((_, i) => i !== index)); }}>删除编译命令</button>
          </div>
        </>;
      }}
    </ConfigNodeList>
    <button type="button" disabled={locked} onClick={() => { const index = commands.length; replace([...commands, { command: '', workDir: '', outputs: [{ name: '', path: '' }] }]); setOpenRequest({ index, nonce: ++nonce.current }); }}>添加编译命令</button>
    {confirming && <CompileFileSaveDialog command={confirming.command} onCancel={() => finishConfirm(false)} onConfirm={command => finishConfirm(true, command)} />}
  </>;
}
function CompileFileSaveDialog({ command, onCancel, onConfirm }: { command: BuildCommandDraft; onCancel: () => void; onConfirm: (command: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const parsed = commandBlanks(command.command);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState(() => commandFillError(command.command, {}));
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const filled = fillCommandBlanks(command.command, values);
  const preview = filled.trim();
  const blankCommand = !command.command.trim();
  const outputs = command.outputs.map(item => item.name.trim()).filter(Boolean).join('、');
  const submit = () => {
    const nextError = commandFillError(command.command, values);
    if (nextError) { setError(nextError); return; }
    onConfirm(preview);
  };
  const dialog = <dialog ref={ref} className="app-dialog compile-save-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={titleId}>确认保存编译命令</h2>
    <p>{commandTitle(command)} · {outputs || '尚未添加产物'}</p>
    {parsed.names.length > 0 && <div className="form-grid">{parsed.names.map((name, index) => <Field key={name} label={name}><input autoFocus={index === 0} value={values[name] || ''} onChange={event => { const next = { ...values, [name]: event.target.value }; setValues(next); setError(commandFillError(command.command, next)); }} /></Field>)}</div>}
    <p className="quiet">{blankCommand ? '编译命令留空。执行时跳过编译命令。' : error ? '编译命令' : '确认后的编译命令'}</p>
    {!blankCommand && <pre className="mono">{error ? filled : preview}</pre>}
    {error && <p className="config-field-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" onClick={onCancel}>返回修改</button><button type="button" className="primary" disabled={!!error} onClick={submit}>确认保存</button></div>
  </dialog>;
  const host = document.querySelector('.app.atlas') ?? document.body;
  return createPortal(dialog, host);
}
function PublishFileFields({ files, buildFiles, locked, onChange }: { files: PublishFileDraft[]; buildFiles?: unknown; locked: boolean; onChange: (files: PublishFileDraft[]) => void }) {
  const nonce = useRef(0);
  const [openRequest, setOpenRequest] = useState<NodeOpenRequest | null>(null);
  const commands = Array.isArray(buildFiles) ? commandsFromFiles(buildFiles) : undefined;
  const catalog = commands?.flatMap((command, index) => command.outputs.map(output => ({ name: output.name.trim(), title: commandTitle(command, index), siblings: command.outputs.map(item => item.name.trim()).filter(name => name && name !== output.name.trim()) })).filter(item => item.name));
  const firstOutput = catalog?.find(item => item.name)?.name || '';
  return <>
    {!files.length && <p className="quiet">暂无发布文件。</p>}
    <ConfigNodeList locked={locked} openRequest={openRequest} locateLabel="快速定位发布文件" locatePlaceholder="搜索文件名称或发布路径…" emptyLabel="没有匹配的发布文件。" removeNoun="发布文件" onRemove={index => onChange(files.filter((_, i) => i !== index))} nodes={files.map((file, index) => ({ title: file.name || `未命名发布文件 ${index + 1}`, summary: `${file.path || '未配置路径'} · ${file.restart === false ? '不重启' : '重启'}` }))}>
      {(index, forget) => {
        const file = files[index];
        if (!file) return null;
        const change = (patch: Partial<PublishFileDraft>) => onChange(files.map((item, i) => i === index ? { ...item, ...patch } : item));
        const source = catalog?.find(item => item.name === file.name);
        return <>
          <Field label="发布文件名称">{catalog ? <select disabled={locked} value={file.name} onChange={event => change({ name: event.target.value })}><option value="">选择编译产物</option>{file.name && !source && <option>{file.name}</option>}{commands!.map((command, commandIndex) => <optgroup key={commandIndex} label={commandTitle(command, commandIndex)}>{command.outputs.filter(item => item.name.trim()).map(item => <option key={item.name.trim()}>{item.name.trim()}</option>)}</optgroup>)}</select> : <input disabled={locked} value={file.name} onChange={event => change({ name: event.target.value })} />}</Field>
          {source && <p className="quiet">来自 {source.title}{source.siblings.length ? `。同一次编译还有 ${source.siblings.join('、')}` : ''}</p>}
          <div className="form-grid"><Field label="发布阶段"><input disabled={locked} value={file.stage} onChange={event => change({ stage: event.target.value })} /></Field><Field label="发布名称(携带发布的绝对路径)"><input disabled={locked} value={file.path} onChange={event => change({ path: event.target.value })} /></Field></div>
          <div className="switchrow"><div><strong>发布后重启进程</strong><div className="desc">发布完成后结束正在运行的对应进程，由系统自动拉起</div></div><input aria-label={`${file.name || `发布文件 ${index + 1}`} 发布后重启`} type="checkbox" checked={file.restart !== false} disabled={locked} onChange={event => change({ restart: event.target.checked })} /></div>
          <details className="config-more"><summary>更多文件设置 · 备份路径：{file.backupPath || '未设置'}</summary><Field label="备份路径（选填）"><input disabled={locked} value={file.backupPath || ''} onChange={event => change({ backupPath: event.target.value })} /></Field></details>
          <div className="config-node-actions"><button type="button" className="danger" disabled={locked} onClick={() => { forget(); onChange(files.filter((_, i) => i !== index)); }}>删除发布文件</button></div>
        </>;
      }}
    </ConfigNodeList>
    <button type="button" disabled={locked} onClick={() => { const index = files.length; onChange([...files, { name: firstOutput, stage: '替换文件', path: '', backupPath: '', restart: true }]); setOpenRequest({ index, nonce: ++nonce.current }); }}>添加发布文件</button>
  </>;
}
function PublishFields({ profile, files, devices, locked, onChange }: { profile: Profile; files?: unknown; devices: Device[]; locked: boolean; onChange: (p: Profile) => void }) {
  const nodes = (profile.nodes || []) as PublishNodeDraft[];
  const shared = (profile.files || []) as PublishFileDraft[];
  const nonce = useRef(0);
  const [openRequest, setOpenRequest] = useState<NodeOpenRequest | null>(null);
  const update = (index: number, patch: Partial<PublishNodeDraft>) => onChange({ ...profile, nodes: nodes.map((node, i) => i === index ? { ...node, ...patch } : node) });
  const ownCount = ownSettingCount(nodes);
  const choices = [...new Set([...shared.map(file => file.name).filter(Boolean), ...nodes.flatMap(node => (node.files || []).map(file => file.name))])];
  const toggleNodeFile = (index: number, name: string) => {
    const node = nodes[index];
    const present = (node.files || []).some(file => file.name === name);
    update(index, { files: present ? node.files.filter(file => file.name !== name) : [...(node.files || []), { name }] });
  };
  const switchToShared = (index: number, name: string) => {
    const next = { ...profile, files: shared.some(file => file.name === name) ? shared : [...shared, suggestShared([nodes[index]], name)] };
    onChange({ ...next, nodes: nodes.map((node, i) => i === index ? { ...node, files: node.files.map(file => file.name === name ? { name } : file) } : node) });
  };
  return <>
    <h4>公共发布路径 · {shared.length}</h4>
    <p className="quiet">各节点共用的阶段、发布路径、备份路径和重启设置。节点只选择要发布哪些文件。</p>
    {ownCount > 0 && <div className="notice">{ownCount} 个节点文件仍单独填写了发布路径。<button type="button" disabled={locked} onClick={() => { const next = structuredClone(profile); extractShared(next); onChange(next); }}>提取为公共配置</button></div>}
    <PublishFileFields files={shared} buildFiles={files} locked={locked} onChange={next => onChange({ ...profile, files: next })} />
    <h4>发布节点 · {nodes.length}</h4>
    {!nodes.length && <p className="quiet">暂无发布目标，可仅执行编译。</p>}
    <ConfigNodeList locked={locked} openRequest={openRequest} onRemove={index => onChange({ ...profile, nodes: nodes.filter((_, i) => i !== index) })} nodes={nodes.map((node, index) => ({ title: `${node.device || '未选择设备'} · 节点 ${index + 1}`, summary: `${devices.find(device => device.id === node.device)?.host || '未配置主机'} · ${(node.files || []).length} 个发布文件 · ${(node.files || []).map(file => file.name || '未命名文件').join('、') || '暂无文件'}` }))}>
      {(index, forget) => {
        const node = nodes[index];
        if (!node) return null;
        return <>
          <h4>节点基础信息</h4>
          <div className="field"><span>发布设备</span><DeviceCascade devices={devices} locked={locked} deviceLabel="发布设备" value={node.device || ''} onChange={id => update(index, { device: id })} /></div>
          <h4>发布文件 · {(node.files || []).length}</h4>
          {choices.length ? <div className="chips">{choices.map(name => {
            const entry = (node.files || []).find(file => file.name === name);
            const own = entry && !nameOnly(entry);
            return <span key={name} className="inline-flex">
              <button type="button" aria-pressed={Boolean(entry)} disabled={locked} title={own ? `节点单独路径 ${entry.path}` : shared.find(file => file.name === name)?.path || '公共发布路径中没有这个文件'} onClick={() => toggleNodeFile(index, name)}>{entry ? <IconCheck size={13} /> : <IconPlus size={13} />}{name}{own ? ' · 节点路径' : ''}</button>
              {own && <button type="button" disabled={locked} onClick={() => switchToShared(index, name)}>改用公共</button>}
            </span>;
          })}</div> : <p className="quiet">先在公共发布路径中添加文件。</p>}
          <div className="config-node-actions"><button type="button" disabled={locked} className="danger" onClick={() => {
            forget();
            onChange({ ...profile, nodes: nodes.filter((_, i) => i !== index) });
          }}>删除发布目标</button></div>
        </>;
      }}
    </ConfigNodeList>
    <button disabled={locked} onClick={() => { const index = nodes.length; onChange({ ...profile, nodes: [...nodes, { device: devices[0]?.id || '', files: [] }] }); setOpenRequest({ index, nonce: ++nonce.current }); }}>添加发布目标</button>
  </>;
}
type DeviceRef = { kind: string; title: string; desc: string; route: string; state?: unknown; icon: 'log' | 'build' };
type DeviceCheck = { status?: Status; at?: number; keyInstalled?: boolean; checking?: boolean };
function latestCheck(own?: DeviceCheck, auto?: DeviceCheck) {
  if (!own) return auto;
  if (!auto?.at || (own.at ?? 0) >= auto.at) return own;
  return { ...own, status: auto.status, at: auto.at };
}
const builderPart = (value: Profile) => (value.builder && typeof value.builder === 'object' ? value.builder : value) as Profile;
const serverNodesOf = (value: Profile) => ((value.server && typeof value.server === 'object' ? (value.server as Profile).nodes : value.nodes) || []) as { device: string; files?: unknown[] }[];
function deviceRefs(id: string, view: View | undefined, profiles: Record<string, Profile>, builderNames: string[]): DeviceRef[] {
  const refs: DeviceRef[] = [];
  (view?.config.nodes || []).forEach(node => {
    if (node.device === id) refs.push({ kind: '采集规则', title: `${view?.name || '当前规则'} · 节点「${node.alias || '未命名'}」`, desc: `${node.logs.length} 种日志类型`, route: '/collect', icon: 'log' });
  });
  Object.entries(profiles).forEach(([name, profile]) => {
    const merged = Boolean(profile.server && typeof profile.server === 'object');
    if (builderNames.includes(name) && builderPart(profile).device === id) refs.push({ kind: '编译配置', title: `${name} · 编译设备`, desc: `${((builderPart(profile).files as unknown[]) || []).length} 个编译文件`, route: '/build', state: { builder: name }, icon: 'build' });
    serverNodesOf(profile).forEach(node => {
      if (node.device === id) refs.push({ kind: merged ? '组合配置' : '发布配置', title: `${name} · 发布节点`, desc: `${(node.files || []).length} 条文件映射`, route: '/build', state: builderNames.includes(name) ? { builder: name } : undefined, icon: 'build' });
    });
  });
  return refs;
}
function deviceRoles(refs: DeviceRef[]) {
  const roles = new Set<string>();
  refs.forEach(ref => roles.add(ref.kind === '采集规则' ? '日志设备' : ref.kind === '编译配置' ? '构建节点' : '发布节点'));
  return roles.size ? [...roles] : ['未分组'];
}
const deviceIdPattern = /^[\p{L}\d][\p{L}\d.\-_:]{0,63}$/u;
function Devices({
  devices,
  autoChecks,
  view,
  locked,
  taskRunning,
  run,
  refresh,
  navigate,
  bindAction,
  active,
  ask,
  pendingForget,
  onPendingForget,
  onForgetHeading
}: {
  devices: Device[];
  autoChecks: Record<string, DeviceCheck>;
  view?: View;
  locked: boolean;
  taskRunning: boolean;
  run: Run;
  refresh: () => Promise<void>;
  navigate: (to: string, state?: unknown) => Promise<boolean>;
  bindAction: { current: (() => void) | null };
  active: boolean;
  ask: (options: DialogOptions) => Promise<string>;
  pendingForget: string | null;
  onPendingForget: () => void;
  onForgetHeading: (subtitle: string | null) => void;
}) {
  const [index, setIndex] = useState(0);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'ready' | 'unknown'>('all');
  const [tab, setTab] = useState<'conn' | 'refs' | 'tasks' | 'danger'>('conn');
  const [checks, setChecks] = useState<Record<string, DeviceCheck>>({});
  const [known, setKnown] = useState<{ id: string; value: string }>();
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [builderNames, setBuilderNames] = useState<string[]>([]);
  const [form, setForm] = useState<{ device: Device; index: number | null } | null>(null);
  const [formError, setFormError] = useState('');
  const [forgetId, setForgetId] = useState<string | null>(null);
  const [deviceMenu, setDeviceMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  const feedback = useContext(FeedbackContext);
  const confirm = feedback.confirm;
  const d = devices[index];
  const recordCheck = (id: string, patch: DeviceCheck) => {
    setChecks(old => ({ ...old, [id]: { ...old[id], ...patch } }));
    const message = patch.status?.message;
    if (message) {
      if (patch.status?.state === 'error') feedback.error(message);
      else feedback.notice(message);
    }
  };
  useEffect(() => { if (index >= devices.length && devices.length) setIndex(devices.length - 1); }, [devices.length, index]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void run(async () => {
      const [b, s] = await Promise.all([
        call<{ names: string[] }>('profiles.list', { role: 'builder' }),
        call<{ names: string[] }>('profiles.list', { role: 'server' })
      ]);
      const names = [...new Set([...(b.names || []), ...(s.names || [])])];
      const read = await Promise.all(names.map(async name => [name, (await call<{ profile: Profile }>('profiles.read', { name })).profile] as const));
      if (cancelled) return;
      setBuilderNames(b.names || []);
      setProfiles(Object.fromEntries(read));
    });
    return () => { cancelled = true; };
  }, [active]);
  useEffect(() => {
    if (!active || !d?.id) return;
    let cancelled = false;
    call<DeviceTrust>('devices.lookupTrust', { id: d.id }).then(
      value => { if (!cancelled) setKnown({ id: d.id, value: value?.known?.fingerprint || '无此行' }); },
      () => { if (!cancelled) setKnown({ id: d.id, value: '读取失败' }); }
    );
    return () => { cancelled = true; };
  }, [active, d?.id, d?.fingerprint]);
  const openForm = (device: Device, at: number | null) => { setFormError(''); setForm({ device: structuredClone(device), index: at }); };
  useEffect(() => {
    if (!active) return;
    bindAction.current = () => openForm({ id: '', host: '', port: 22, user: 'root' }, null);
    return () => { bindAction.current = null; };
  });
  useEffect(() => {
    if (!deviceMenu) return;
    const close = () => setDeviceMenu(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [deviceMenu]);
  const saveForm = async () => {
    if (!form) return;
    const device = { ...form.device, id: form.device.id.trim(), host: form.device.host.trim(), user: 'root' };
    if (!device.id || !device.host) { setFormError('设备 ID 和主机地址不能为空'); return; }
    if (!deviceIdPattern.test(device.id) || device.id.includes('..')) { setFormError('设备 ID 格式不正确'); return; }
    if (devices.some((item, i) => item.id === device.id && i !== form.index)) { setFormError('设备 ID 重复'); return; }
    if (!(device.port >= 1 && device.port <= 65535)) { setFormError('SSH 端口范围为 1–65535'); return; }
    const next = form.index === null ? [...devices, device] : devices.map((item, i) => i === form.index ? device : item);
    await call('devices.save', { devices: next });
    setForm(null);
    setIndex(form.index === null ? next.length - 1 : form.index);
    await refresh();
  };
  const copyDevice = async (from: number) => {
    const source = devices[from];
    if (!source?.id) return;
    let number = 1;
    let id = '';
    do {
      const suffix = `-copy-${number++}`;
      id = Array.from(source.id).slice(0, 64 - suffix.length).join('') + suffix;
    } while (devices.some(item => item.id === id));
    const next = [...devices, { ...structuredClone(source), id }];
    await call('devices.save', { devices: next });
    setIndex(next.length - 1);
    feedback.notice(`已复制为 ${id}`);
    await refresh();
  };
  const refsOf = (id: string) => deviceRefs(id, view, profiles, builderNames);
  const refs = d ? refsOf(d.id) : [];
  const deleteDevice = () => void run(async () => {
    if (!d) return;
    const message = refs.length ? `设备 ${d.id} 仍被 ${refs.length} 处引用，删除后这些配置会在保存时报错。确认删除？` : `删除设备 ${d.id}？`;
    if (!await confirm(message)) return;
    await call('devices.save', { devices: devices.filter((_, i) => i !== index) });
    setIndex(0);
    setTab('conn');
    await refresh();
  });
  const checkDevice = () => void run(async () => {
    if (!d?.id) return;
    const r = await call<Status[]>('devices.check', { ids: [d.id] });
    recordCheck(d.id, { status: r[0], at: Date.now() });
  });
  const installKey = () => void run(async () => {
    if (!d?.id) return;
    const r = await call<Status[]>('devices.check', { ids: [d.id] });
    const next = r[0];
    recordCheck(d.id, { status: next, at: Date.now() });
    if (next?.state === 'error') return;
    if (next?.state === 'untrusted') {
      if (!next.fingerprint || !await confirm(`请核对设备指纹：\n${next.fingerprint}\n\n确认信任此设备？`)) return;
      recordCheck(d.id, { status: await call<Status>('devices.trust', { id: d.id, fingerprint: next.fingerprint }) });
    }
    const password = await requestPassword();
    if (password === null) return;
    const installed = await call<Status>('devices.installKey', { id: d.id, password });
    recordCheck(d.id, { status: installed, keyInstalled: installed?.state === 'ready' });
    await refresh();
  });
  const forgetting = forgetId ? devices.find(device => device.id === forgetId) : undefined;
  useEffect(() => {
    if (!active) {
      setForgetId(null);
      onForgetHeading(null);
    }
  }, [active, onForgetHeading]);
  useEffect(() => {
    if (!active || !pendingForget) return;
    const found = devices.findIndex(device => device.id === pendingForget);
    if (found < 0) {
      if (devices.length > 0) onPendingForget();
      return;
    }
    setIndex(found);
    onForgetHeading('正在读取 known_hosts。');
    setForgetId(pendingForget);
    onPendingForget();
  }, [active, pendingForget, devices, onForgetHeading, onPendingForget]);
  if (active && forgetting) return <ForgetFingerprint device={forgetting} taskRunning={taskRunning} locked={locked} ask={ask} run={run} notice={feedback.notice} refresh={refresh} onClose={() => { setForgetId(null); onForgetHeading(null); }} onSubtitle={onForgetHeading} />;
  const query = search.trim().toLowerCase();
  const list = devices.map((device, i) => ({ device, i })).filter(({ device }) => {
    if (filter === 'ready' && !device.fingerprint) return false;
    if (filter === 'unknown' && device.fingerprint) return false;
    return !query || `${device.id} ${device.host}`.toLowerCase().includes(query);
  });
  const check = d ? latestCheck(checks[d.id], autoChecks[d.id]) : undefined;
  const roles = deviceRoles(refs);
  const refGroups = refs.reduce<Record<string, DeviceRef[]>>((groups, ref) => ({ ...groups, [ref.kind]: [...(groups[ref.kind] || []), ref] }), {});
  const tabs = [['conn', '连接', null], ['refs', '引用', refs.length], ['tasks', '最近任务', 0], ['danger', '危险操作', null]] as const;
  const knownValue = known && d && known.id === d.id ? known.value : '读取中…';
  const host = document.querySelector('.app.atlas') || document.body;
  return <div className="v10 v10-page devices-v10">
    {deviceMenu && createPortal(<div className="device-context-menu" role="menu" aria-label="设备操作" style={{ left: deviceMenu.x, top: deviceMenu.y }} onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}><button type="button" role="menuitem" autoFocus disabled={locked || !devices[deviceMenu.index]?.id} onClick={() => { const target = deviceMenu.index; setDeviceMenu(null); void run(() => copyDevice(target)); }}>复制设备</button></div>, document.body)}
    <div className="grid g-devices fill">
      <section className="panel">
        <header className="panel-hd"><div><h2>设备列表</h2></div><span className="tag">{devices.length} 台</span></header>
        <div className="panel-bd tight"><div className="stack" style={{ height: '100%' }}>
          <div className="row" style={{ flexWrap: 'nowrap' }}><input aria-label="搜索设备" placeholder="搜索名称或 IP" style={{ flex: 1, minWidth: 0, minHeight: 32, padding: '5px 9px', border: '1px solid var(--c-line-strong)', borderRadius: 'var(--r-2)', background: 'var(--c-surface)', color: 'var(--c-ink)' }} value={search} onChange={event => setSearch(event.target.value)} /></div>
          <div className="seg" role="group" aria-label="信任筛选">{([['all', '全部'], ['ready', '已信任'], ['unknown', '待验证']] as const).map(([value, label]) => <button type="button" key={value} className={filter === value ? 'on' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
          <div className="rows" role="region" aria-label="设备列表" style={{ border: '1px solid var(--c-line)', borderRadius: 9 }}>{list.map(({ device, i }) => <button type="button" key={`${device.id}-${i}`} className={`rowitem ${index === i ? 'on' : ''}`} aria-current={index === i ? 'true' : undefined} onClick={() => { setIndex(i); setTab('conn'); }} onContextMenu={event => { event.preventDefault(); setIndex(i); setDeviceMenu({ x: Math.max(8, Math.min(event.clientX, window.innerWidth - 168)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 52)), index: i }); }}>
            <div className="ico-box"><IconMonitor size={17} /></div>
            <div className="t"><b>{device.id || '新设备'}</b><small>{device.host}:{device.port || 22} · {deviceRoles(refsOf(device.id)).join(' / ')}</small></div>
            <span className="side"><i className={`dot ${device.fingerprint ? 'ok' : 'warn'}`} title={device.fingerprint ? '已信任' : '待验证'} /></span>
          </button>)}{!list.length && <p className="hint" style={{ padding: 16 }}>{devices.length ? '没有匹配的设备' : '还没有设备。点右上角「新增设备」。'}</p>}</div>
        </div></div>
      </section>
      <section className="panel">
        <header className="panel-hd"><div><h2>{d ? d.id : '设备详情'}</h2>{d && <div className="sub">{d.host}:{d.port} · {roles.join(' / ')}</div>}</div></header>
        {d ? <>
          <div className="tabs" role="tablist">{tabs.map(([key, label, count]) => <button type="button" role="tab" key={key} aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}{count !== null && <span className="cnt">{count}</span>}</button>)}</div>
          <div className="panel-bd">
            {tab === 'conn' && <div className="stack">
              <div className="kv fp">
                <div><span>设备 ID</span><b>{d.id}</b></div>
                <div><span>地址</span><b className="mono">{d.host}:{d.port}</b></div>
                <div><span>登录用户</span><b>{d.user || 'root'}（当前仅支持 root）</b></div>
                <div><span>已记录指纹</span><b className="mono">{d.fingerprint || check?.status?.fingerprint || '尚未确认'}</b></div>
                <div><span>known_hosts</span><b className="mono">{knownValue}</b></div>
                <div><span>公钥</span><b>{check?.keyInstalled ? '已安装' : '未安装'}</b></div>
                <div><span>状态</span><b>{check?.checking ? <span className="badge">检测中…</span> : <StatusLabel value={check?.status} />}</b></div>
                <div><span>最近检测</span><b>{check?.checking ? '启动时自动检测中…' : check?.at ? new Date(check.at).toLocaleString('zh-CN', { hour12: false }) : '尚未检测'}</b></div>
              </div>
              {check?.status?.state === 'ready' && check.keyInstalled ? null : <p className="hint">首次使用依次完成：检测连接、确认指纹、安装公钥。</p>}
              <div className="btn-row">
                <button type="button" className="btn" disabled={locked || !d.id} onClick={checkDevice}><IconShield size={16} />检测连接</button>
                <button type="button" className="btn" disabled={locked || !d.id || !!check?.keyInstalled} onClick={installKey}><IconKey size={16} />安装公钥</button>
                <button type="button" className="btn sm" disabled={locked} onClick={() => openForm(d, index)}><IconEdit size={14} />编辑设备</button>
                <button type="button" className={`btn ${d.fingerprint?.trim() ? 'danger' : ''}`} disabled={locked || !d.id} onClick={() => { onForgetHeading('正在读取 known_hosts。'); setForgetId(d.id); }}>清除指纹…</button>
              </div>
              {taskRunning && <div className="note warn">任务运行中，设备编辑与删除已禁用。</div>}
            </div>}
            {tab === 'refs' && (refs.length ? <div className="stack">
              <div className="note"><b>{d.id}</b> 被 <b>{refs.length}</b> 处引用。删除前请先处理这些引用，否则相关配置会在保存时报错。</div>
              {Object.entries(refGroups).map(([kind, items]) => <div key={kind}>
                <div className="row between" style={{ marginBottom: 6 }}><b>{kind}</b><span className="tag">{items.length} 处</span></div>
                <div className="reflist">{items.map((ref, i) => <button type="button" className="refitem" key={`${ref.title}-${i}`} onClick={() => void navigate(ref.route, ref.state)}>{ref.icon === 'log' ? <IconDownload size={17} /> : <IconHammer size={17} />}<div className="t"><b>{ref.title}</b><small>{ref.desc}</small></div><IconChevronRight size={14} /></button>)}</div>
              </div>)}
            </div> : <div className="empty"><div className="box"><IconDoc size={26} /></div><b>这台设备没有被任何规则引用</b><p>它目前不参与日志采集或编译发布。</p></div>)}
            {tab === 'tasks' && <div className="empty"><div className="box"><IconClock size={26} /></div><b>这台设备还没有任务记录</b><p>完成一次采集或发布后，这里会列出该设备的结果。</p></div>}
            {tab === 'danger' && <div className="stack">
              <div><b>重命名设备 ID</b><p className="hint" style={{ marginTop: 4 }}>改名会让上面列出的 {refs.length} 处引用失效，需要逐份修改这些配置。</p><div className="btn-row" style={{ marginTop: 8 }}><button type="button" className="btn" disabled={locked} onClick={() => openForm(d, index)}>重命名…</button></div></div>
              <div className="sep" />
              <div><b>删除设备</b><p className="hint" style={{ marginTop: 4 }}>{refs.length ? `这台设备仍被 ${refs.length} 处引用，删除后相关配置在保存时会报错。` : '这台设备当前没有被引用。'}</p><div className="btn-row" style={{ marginTop: 8 }}><button type="button" className="btn danger" disabled={locked} onClick={deleteDevice}>删除设备…</button></div></div>
              {taskRunning && <div className="note warn">任务运行中不能删除设备。</div>}
            </div>}
          </div>
        </> : <div className="panel-bd"><div className="empty"><div className="box"><IconMonitor size={26} /></div><b>{devices.length ? '未选择设备' : '还没有设备'}</b><p>{devices.length ? '从左侧选择一台设备查看详情。' : '点击右上角「新增设备」，填写连接信息。'}</p></div></div>}
      </section>
    </div>
    {form && createPortal(<><div className="drawer-scrim" onClick={() => setForm(null)} /><aside className="drawer v10" role="dialog" aria-modal="true" aria-labelledby="device-drawer-title">
      <header className="drawer-hd"><div><h3 id="device-drawer-title">{form.index === null ? '新增设备' : '编辑设备'}</h3><div className="sub">{form.index === null ? '保存后停留在当前页面' : `${devices[form.index]?.host}:${devices[form.index]?.port}`}</div></div><button type="button" className="btn sm ghost" aria-label="关闭" onClick={() => setForm(null)}><IconClose size={16} /></button></header>
      <div className="drawer-bd"><div className="stack"><div className="form">
        <label className="field"><span>设备 ID</span><input aria-label="设备 ID" autoFocus value={form.device.id} placeholder="例如 edge-c" onChange={event => setForm({ ...form, device: { ...form.device, id: event.target.value } })} /><span className="tip">允许字母、数字、点、连字符、下划线、冒号；不能包含 ..</span></label>
        <label className="field"><span>SSH 主机</span><input aria-label="SSH 主机" value={form.device.host} placeholder="IP 或域名" onChange={event => setForm({ ...form, device: { ...form.device, host: event.target.value } })} /></label>
        <label className="field"><span>SSH 端口</span><input aria-label="SSH 端口" type="number" min={1} max={65535} value={form.device.port} onChange={event => setForm({ ...form, device: { ...form.device, port: Number(event.target.value) } })} /></label>
        <label className="field"><span>SSH 用户</span><input value="root" disabled /><span className="tip">当前仅支持 root 用户</span></label>
      </div>
        <div className="note">用途分组不再手工维护：由这台设备被哪些规则引用自动推导（构建节点 / 发布节点 / 日志设备）。</div>
        {formError && <div className="note danger" role="alert">{formError}</div>}
      </div></div>
      <footer className="drawer-ft"><span className="note">{form.index === null ? '保存后留在当前页面。要采集它，请把它加入日志规则的节点。' : '修改会写回设备清单'}</span><div className="btn-row end"><button type="button" className="btn" onClick={() => setForm(null)}>取消</button><button type="button" className="btn primary" disabled={locked} onClick={() => void run(saveForm)}><IconCheck size={16} />保存</button></div></footer>
    </aside></>, host)}
  </div>;
}
type Profile = Record<string, unknown>;
function Dhcp({ devices }: { devices: Device[] }) {
  return <DhcpWorkbench devices={devices} />;
}
function Sync({
  devices,
  run
}: {
  devices: Device[];
  run: Run;
}) {
  const [directory, setDirectory] = useState('');
  const [recursive, setRecursive] = useState(true);
  const [target, setTarget] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [showPlan, setShowPlan] = useState(false);
  const [queue, setQueue] = useState<LocalFile[]>([]);
  return <div className="content-grid"><section className="surface"><header className="surface-hd"><h3>本地待同步文件</h3><div className="inline-flex"><span className="tag">{queue.length} 项</span><button type="button" className="btn sm" onClick={() => setQueue([])}>清空</button></div></header>{queue.length ? <div style={{ overflow: 'auto' }}><table className="data-table"><thead><tr><th>文件名</th><th>大小</th><th>操作</th></tr></thead><tbody>{queue.map(file => <tr key={file.path}><td className="mono">{file.name}<div className="muted tiny">{file.path}</div></td><td>{file.size} B</td><td><button type="button" className="btn sm ghost" onClick={() => setQueue(queue.filter(item => item.path !== file.path))}>移除</button></td></tr>)}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><IconFolder size={29} /></div><h3>尚未选择本地目录</h3><p>选择一个本地目录，预览其中的文件。这里不会访问服务器。</p></div>}</section>
    <section className="surface"><header className="surface-hd"><h3>目标路径</h3><span className="tag warn">草稿</span></header><div className="surface-body"><label className="field"><span>本地目录</span><PathInput value={directory} onChange={setDirectory} /></label><label className="checkrow"><input type="checkbox" checked={recursive} onChange={e => setRecursive(e.target.checked)} />包含子目录</label><div className="v-gap" /><div className="field"><span>目标设备</span>{devices.length ? <DeviceCascadeMulti devices={devices} selected={selected} onChange={ids => { setSelected(ids); setShowPlan(false); }} /> : <div className="hint">设备库是空的</div>}</div><div className="v-gap" /><label className="field"><span>远端目录（仅计划）</span><input value={target} onChange={e => { setTarget(e.target.value); setShowPlan(false); }} placeholder="/opt/app/data" /></label><div className="v-gap" /><div className="notice warn">目前只支持查看文件清单与目标路径，暂不能上传或覆盖远端文件。</div>{showPlan && <div className="preview-rows" style={{ marginTop: 12 }}><div className="preview-row"><span>本地目录</span><strong>{directory || '未选择'}</strong></div><div className="preview-row"><span>目标设备</span><strong>{selected.join('、') || '未选择'}</strong></div><div className="preview-row"><span>远端目录</span><strong>{target || '未填写'}</strong></div><div className="preview-row"><span>文件数量</span><strong>{queue.length} 项</strong></div></div>}</div><div className="action-foot"><div className="hint">不支持真实同步</div><div className="inline-flex"><button type="button" className="btn" onClick={() => void run(async () => { if (!directory.trim()) throw Error('请选择本地目录'); setQueue(await previewDirectory(directory, recursive)); })}>扫描本地文件</button><button type="button" className="btn primary" onClick={() => setShowPlan(true)}>查看同步计划</button></div></div></section></div>;
}
