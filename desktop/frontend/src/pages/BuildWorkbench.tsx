import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { readRegistry } from '../features/configs/model';
import { commandBlanks, commandDraftError, commandTitle, commandsFromFiles, filesFromCommands, type BuildCommandDraft } from '../features/compile-command';
import { legacyNodesOf, sharedOf } from '../features/publish-nodes';
import { ReadingDesk } from '../components/ReadingDesk';
import { call, type Device } from '../bridge';
import { IconCheck, IconDoc, IconEdit, IconFolder, IconPlay, IconPlus } from '../icons';

type Profile = Record<string, unknown>;
type Props = {
  available: boolean;
  enabled: boolean;
  devices: Device[];
  run: <T>(operation: () => Promise<T>) => Promise<T | undefined>;
  start: (method: string, params: unknown, kind: string) => Promise<void>;
  confirm: (message: string) => Promise<boolean>;
  ask: (title: string, message: string, actions: { value: string; label: string; kind?: 'primary' | 'danger' }[]) => Promise<string>;
  bindGuard: (guard: (() => Promise<boolean>) | null) => void;
  createConfig: () => void;
  editConfig: (name: string) => void;
};
const builderOf = (value: Profile): Profile => value.builder && typeof value.builder === 'object' ? value.builder as Profile : value;
const withBuilder = (source: Profile, builder: Profile): Profile => source.builder && typeof source.builder === 'object' ? { ...source, builder } : builder;
const devicesKey = 'codertool.build.publishDevices';
const readPublishDevices = (): string[] => {
  try { const value = JSON.parse(localStorage.getItem(devicesKey) || '[]'); return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []; } catch { return []; }
};
const buildCommands = (value?: Profile) => commandsFromFiles(value?.files as unknown[] | undefined).map((command, index) => ({ ...command, title: commandTitle(command, index) }));
const outputNames = (value?: Profile) => buildCommands(value).flatMap(command => command.outputs.map(item => item.name.trim()).filter(Boolean));
const buildModes = [
  { id: 'both', label: '编译并发布' },
  { id: 'compile', label: '仅编译' },
  { id: 'publish', label: '仅发布' }
] as const;
const modeDetail: Record<string, string> = { both: '编译并发布', compile: '仅编译', publish: '仅发布（使用编译机已有产物）' };
type BuildMode = (typeof buildModes)[number]['id'];

export function BuildWorkbench({ available, enabled, devices, run, start, confirm, ask, bindGuard, createConfig, editConfig }: Props) {
  const location = useLocation();
  const pathname = location.pathname;
  const [builders, setBuilders] = useState<string[]>([]);
  const [servers, setServers] = useState<string[]>([]);
  const [builder, setBuilder] = useState('');
  const [envelope, setEnvelope] = useState<Profile>();
  const [profile, setProfile] = useState<Profile>();
  const [deskDraft, setDeskDraft] = useState<Profile | null>(null);
  const [deskCommands, setDeskCommands] = useState<BuildCommandDraft[]>([]);
  const [deskDirty, setDeskDirty] = useState(false);
  const [desk, setDesk] = useState<{ file: number; confirm: boolean } | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [publishDevices, setPublishDevices] = useState<string[]>(readPublishDevices);
  const [serverProfiles, setServerProfiles] = useState<Record<string, Profile>>({});
  const [mode, setMode] = useState<BuildMode>('both');
  const [restore, setRestore] = useState(false);
  const [backup, setBackup] = useState(true);
  const [restart, setRestart] = useState(true);
  const generation = useRef(0);

  useEffect(() => {
    if (!available || pathname !== '/build') return;
    let cancelled = false;
    void run(async () => {
      const [b, s] = await Promise.all([
        call<{ names: string[] }>('profiles.list', { role: 'builder' }),
        call<{ names: string[] }>('profiles.list', { role: 'server' })
      ]);
      if (cancelled) return;
      setBuilders(b.names || []);
      setServers(s.names || []);
      setTargets(old => old.filter(name => (s.names || []).includes(name)));
      const registry = readRegistry(localStorage).state;
      const preferred = (b.names || []).find(name => registry.defaults.build === (registry.diskIds[name] || `disk:${name}`));
      const requested = (location.state as { builder?: string } | null)?.builder;
      const candidate = requested && (b.names || []).includes(requested) ? requested : builder && (b.names || []).includes(builder) ? builder : preferred || (b.names || [])[0] || '';
      setBuilder(candidate);
      if (candidate) {
        const p = await call<{ profile: Profile }>('profiles.read', { name: candidate });
        if (!cancelled) {
          setEnvelope(p.profile);
          const next = builderOf(p.profile);
          setProfile(next);
          setFiles(old => old.filter(name => outputNames(next).includes(name)));
        }
      } else setProfile(undefined);
    });
    return () => { cancelled = true; };
    // Refetch when opening the workspace, not on each user selection.
  }, [available, pathname, location.state]);

  const serverKey = servers.join('\n');
  useEffect(() => {
    if (!available || pathname !== '/build') return;
    let cancelled = false;
    const epoch = ++generation.current;
    const required = [...new Set(servers)];
    if (!required.length) { setServerProfiles({}); return; }
    void run(async () => {
      const results = await Promise.all(required.map(async name => ({ name, profile: (await call<{ profile: Profile }>('profiles.read', { name })).profile })));
      if (!cancelled && epoch === generation.current) setServerProfiles(Object.fromEntries(results.map(item => [item.name, item.profile])));
    });
    return () => { cancelled = true; };
  }, [serverKey, available, pathname]);

  const pickedDevices = publishDevices.filter(id => devices.some(device => device.id === id));
  useEffect(() => { localStorage.setItem(devicesKey, JSON.stringify(publishDevices)); }, [publishDevices]);

  const selectBuilder = async (name: string) => {
    if (deskDirty) {
      const choice = await ask('有未保存的配置修改', '切换编译配置会放弃当前草稿。', [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并切换', kind: 'danger' }]);
      if (choice !== 'discard') return;
      setDeskDirty(false);
      setDesk(null);
    }
    if (!name) { setBuilder(''); setEnvelope(undefined); setProfile(undefined); setFiles([]); return; }
    const value = (await call<{ profile: Profile }>('profiles.read', { name })).profile;
    setBuilder(name);
    setEnvelope(value);
    setProfile(builderOf(value));
    setFiles([]);
  };
  useEffect(() => {
    bindGuard(async () => {
      if (!deskDirty) return true;
      const choice = await ask('有未保存的配置修改', '编译配置有未保存的修改。离开会放弃这些草稿。', [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并离开', kind: 'danger' }]);
      if (choice !== 'discard') return false;
      setDeskDirty(false);
      setDesk(null);
      setDeskDraft(null);
      return true;
    });
    return () => bindGuard(null);
  });
  const planSource = (name: string) => serverProfiles[name] || {};
  const openDesk = () => {
    if (!envelope) return;
    setDeskDraft(structuredClone(envelope));
    setDeskCommands(commandsFromFiles(builderOf(envelope).files as unknown[]));
    setDesk({ file: 0, confirm: false });
    setDeskDirty(false);
  };
  const patchCommand = (index: number, patch: Partial<BuildCommandDraft>) => {
    setDeskCommands(old => old.map((command, i) => i === index ? { ...command, ...patch } : command));
    setDeskDirty(true);
  };
  const saveDesk = async () => {
    if (!deskDraft || !builder) return;
    for (let index = 0; index < deskCommands.length; index += 1) {
      const command = deskCommands[index];
      const message = commandDraftError(command, deskCommands.filter((_, i) => i !== index));
      const blanks = commandBlanks(command.command);
      if (message || blanks.names.length) throw Error(message || `编译命令仍有未填写的空位 ${blanks.names.join('、')}`);
    }
    const next = withBuilder(deskDraft, { ...builderOf(deskDraft), files: filesFromCommands(deskCommands) });
    await call('profiles.save', { name: builder, profile: next });
    setEnvelope(next);
    setServerProfiles(old => builder in old ? { ...old, [builder]: next } : old);
    setProfile(builderOf(next));
    setFiles(old => old.filter(name => outputNames(builderOf(next)).includes(name)));
    setDeskDirty(false);
    setDesk(null);
  };
  const discardDesk = () => { setDeskDirty(false); setDesk(null); setDeskDraft(null); };
  const commands = useMemo(() => buildCommands(profile), [profile]);
  const names = commands.flatMap(command => command.outputs.map(item => item.name.trim()).filter(Boolean));
  const selectedCommands = commands.filter(command => command.outputs.some(item => files.includes(item.name.trim())));
  const publishing = mode !== 'compile';
  const included = publishing ? targets.flatMap(config => {
    const shared = sharedOf(planSource(config));
    return pickedDevices.flatMap(device => files.flatMap(name => {
      const setting = shared.find(item => item.name === name);
      return setting ? [{ name, path: setting.path || '', restart: setting.restart, device, config }] : [];
    }));
  }) : [];
  const restartCount = restart ? included.filter(item => item.restart !== false).length : 0;
  const selectedDevices = [...new Set(included.map(item => item.device))];
  const unconfigured = publishing ? targets.flatMap(config => files.filter(name => !sharedOf(planSource(config)).some(item => item.name === name))) : [];
  const defaultBuilder = useMemo(() => {
    const registry = readRegistry(localStorage).state;
    return builders.find(name => registry.defaults.build === (registry.diskIds[name] || `disk:${name}`)) || '';
  }, [builders]);
  const pickFiles = (next: string[]) => setFiles(next);
  const toggleFile = (name: string) => pickFiles(files.includes(name) ? files.filter(s => s !== name) : [...files, name]);
  const toggleServer = (name: string) => {
    const on = !targets.includes(name);
    // Older profiles saved their nodes; offer them as the first pick.
    if (on && !pickedDevices.length) setPublishDevices(legacyNodesOf(planSource(name)).map(node => node.device).filter(id => devices.some(device => device.id === id)));
    setTargets(on ? [...targets, name] : targets.filter(s => s !== name));
  };
  const toggleDevice = (id: string) => setPublishDevices(pickedDevices.includes(id) ? pickedDevices.filter(item => item !== id) : [...pickedDevices, id]);
  const changeMode = (next: BuildMode) => setMode(next);
  const moveMode = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = buildModes.findIndex(item => item.id === mode);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    changeMode(buildModes[(index + step + buildModes.length) % buildModes.length].id);
  };
  const waitingProfiles = publishing && targets.some(name => !serverProfiles[name]);
  const missingTarget = publishing && !targets.length;
  const missingDevices = publishing && !pickedDevices.length;
  const noMapping = publishing && !missingTarget && !missingDevices && !waitingProfiles && files.length > 0 && !included.length;
  const blocked = !builder || !files.length || missingTarget || missingDevices || waitingProfiles || noMapping;
  const action = buildModes.find(item => item.id === mode)?.label || '编译并发布';
  const submit = async () => {
    if (!available) throw new Error('当前后端没有提供编译发布能力；不执行模拟成功操作。');
    if (blocked) return;
    if (mode !== 'publish' && restore) {
      const accepted = await confirm('更新源码会在编译机上执行 git checkout -f，强制丢弃已跟踪文件的本地修改后再拉取分支。确认继续？');
      if (!accepted) return;
    }
    const restartNote = publishing && restartCount ? `，发布后结束 ${restartCount} 个对应进程` : '';
    const detail = mode === 'compile'
      ? `${selectedCommands.length} 条编译命令、${files.length} 个产物，不发布`
      : mode === 'publish'
        ? `不编译，发布 ${files.length} 个已有产物到 ${pickedDevices.join('、')}（${targets.length} 份发布配置）${restartNote}`
        : `${selectedCommands.length} 条编译命令、${files.length} 个产物，发布到 ${pickedDevices.join('、')}（${targets.length} 份发布配置）${restartNote}`;
    if (!await confirm(`即将连接真实设备执行${action}：${detail}。确认开始？`)) return;
    await start('build.start', {
      builder,
      files,
      mode,
      restore: mode !== 'publish' && restore,
      servers: publishing ? targets : [],
      devices: publishing ? pickedDevices : [],
      backup: publishing && backup,
      restart: publishing && restart && restartCount > 0,
      restarts: []
    }, action);
  };
  const runLabel = mode === 'compile' ? '开始编译…' : mode === 'publish' ? '开始发布…' : '编译并发布…';
  const readyNote = !enabled ? '已有任务在运行，完成后可再次开始' : !builder ? '先选择编译配置' : waitingProfiles ? '正在读取发布配置' : mode === 'publish' && !targets.length ? '选择至少一份发布配置' : mode !== 'publish' && !files.length ? '选择至少一个编译产物' : mode === 'both' && !targets.length ? '选择编译产物和发布配置' : missingDevices ? '选择至少一个发布节点' : !files.length ? '选择至少一个产物' : noMapping ? '选中的产物在发布配置中都没有发布路径' : mode === 'compile' ? <>编译 <b>{files.length}</b> 个产物</> : mode === 'publish' ? <>发布到 <b>{selectedDevices.length}</b> 台节点 · {included.length} 条映射</> : <>编译 <b>{files.length}</b> 个产物，发布到 <b>{selectedDevices.length}</b> 台节点</>;
  const deskFile = Math.min(desk?.file ?? 0, Math.max(0, deskCommands.length - 1));
  const editing = deskCommands[deskFile];
  const deskBuilder = deskDraft ? builderOf(deskDraft) : undefined;
  const allOutputs = commands.flatMap((command, commandIndex) => command.outputs.map((item, outputIndex) => ({ key: `${commandIndex}-${outputIndex}`, name: item.name.trim(), path: item.path })));
  const planTable = !publishing || !targets.length
    ? <div className="empty"><div className="box"><IconFolder size={26} /></div><b>{publishing ? '本次未选择发布配置' : '当前为仅编译'}</b><p>{publishing ? '勾选发布配置后，这里会列出每个文件的发布路径。' : '仅编译不连接发布目标。切换到「编译并发布」或「仅发布」后再选择发布配置和节点。'}</p></div>
    : !files.length
      ? <div className="empty"><div className="box"><IconFolder size={26} /></div><b>还没有选择编译产物</b><p>在左侧勾选产物后，这里按产物列出发布路径和目标节点。</p></div>
      : <div className="pub-list">
        {targets.map(name => {
          const source = planSource(name);
          const legacy = legacyNodesOf(source);
          const shared = sharedOf(source);
          return <section key={name} className="pub-group">
            <div className="row between pub-group-hd"><span className="row"><IconDoc size={14} /><b>{name}</b><span className="tag">{source.server ? '组合配置' : '仅发布'}</span></span><button type="button" className="btn xs" disabled={!enabled} title="发布路径在配置管理中修改" onClick={() => editConfig(name)}><IconEdit size={12} />在配置中编辑</button></div>
            {legacy.length > 0 && <p className="hint">配置中还保存着 {legacy.length} 个旧发布节点，发布时不使用，可在配置管理中移除。</p>}
            {!serverProfiles[name] ? <p className="muted">正在读取配置…</p> : files.map(file => {
              const setting = shared.find(item => item.name === file);
              if (!setting) return <div key={file} className="pub-file skip"><div className="pub-file-hd"><b className="mono">{file}</b><span className="tag warn">没有发布路径，会跳过</span></div></div>;
              return <div key={file} className="pub-file">
                <div className="pub-file-hd"><b className="mono">{file}</b><span className="tag">{setting.stage || '未填阶段'}</span><span className="tag">{restart && setting.restart !== false ? '发布后重启' : '不重启'}</span></div>
                <div className="pub-path mono" title={setting.path}>{setting.path || '未填写发布路径'}</div>
                {backup && <div className="pub-sub">备份到 <span className="mono">{setting.backupPath || '发布路径所在目录'}</span></div>}
                <div className="pub-nodes" aria-label={`${file} 的目标节点`}>{pickedDevices.length ? <><span className="pub-sub">{pickedDevices.length} 个节点</span>{pickedDevices.map(id => <span key={id} className="pub-node mono" title={devices.find(device => device.id === id)?.host}>{id}</span>)}</> : <span className="hint">尚未选择发布节点</span>}</div>
              </div>;
            })}
          </section>;
        })}
        {unconfigured.length > 0 && <div className="note warn"><b>{unconfigured.length} 个文件会被跳过</b>：所选发布配置中没有这些产物的发布路径，可点「在配置中编辑」补上。</div>}
      </div>;
  return <div className="v10 v10-page build-v10">
    {deskDirty && <div className="savebar" role="status"><b>{builder || '编译配置'}有未保存修改</b><span>离开本页或切换配置会放弃草稿。</span><div className="inline-flex"><button type="button" className="btn sm" onClick={discardDesk}>放弃修改</button><button type="button" className="btn sm primary" onClick={() => void run(saveDesk)}>保存配置</button></div></div>}
    <div className="row between">
      <div className="row"><label className="muted" htmlFor="build-config">编译配置</label><select id="build-config" className="picker" style={{ minWidth: 220 }} aria-label="选择编译配置" disabled={!available} value={builder} onChange={e => void run(() => selectBuilder(e.target.value))}>{!builder && <option value="">选择编译配置</option>}{builders.map(name => <option key={name} value={name}>{name}{name === defaultBuilder ? ' · 默认' : ''}</option>)}</select><button type="button" className="btn sm" disabled={!available} title="在配置管理中新建一份编译与发布配置" onClick={createConfig}><IconPlus size={14} />新建配置</button>
        <div className="seg" role="radiogroup" aria-label="执行模式" onKeyDown={moveMode}>{buildModes.map(item => <button type="button" key={item.id} role="radio" aria-checked={mode === item.id} className={mode === item.id ? 'on' : ''} tabIndex={mode === item.id ? 0 : -1} disabled={!available} onClick={() => changeMode(item.id)}>{item.label}</button>)}</div></div>
      <span className="muted tiny">编译设备 <b className="mono">{String(profile?.device || '未设置')}</b> · 分支 <b className="mono">{String(profile?.branch || '未设置')}</b></span>
    </div>
    {!available && <div className="note warn" role="status">当前后端没有提供编译发布能力；不执行模拟成功操作。</div>}
    {Boolean(profile?.device) && !devices.some(d => d.id === profile?.device) && <div className="note warn">编译设备 {String(profile?.device)} 不在统一设备库，请先到设备页修复引用。</div>}
    <div className="grid g-build fill">
      <section className="panel">
        <header className="panel-hd"><div><h2>① 编译产物</h2></div><span className="tag">{files.length} / {names.length}</span></header>
        <div className="panel-bd"><div className="stack">
          {allOutputs.length ? <div className="stack sm">{allOutputs.map(item => <label key={item.key} className={`opt ${item.name && files.includes(item.name) ? 'on' : ''}`}><input type="checkbox" checked={!!item.name && files.includes(item.name)} disabled={!enabled || !item.name} onChange={() => toggleFile(item.name)} /><div className="t"><b>{item.name || '未命名产物'}</b><small className="mono">{item.path || '未填路径'}</small></div></label>)}</div> : <p className="hint">该配置未包含可编译文件</p>}
          <div className="btn-row"><button type="button" className="btn sm" disabled={!enabled} onClick={() => pickFiles(names)}>全选</button><button type="button" className="btn sm" disabled={!enabled} onClick={() => pickFiles([])}>清空</button><button type="button" className="btn sm" disabled={!envelope} onClick={openDesk}><IconEdit size={14} />编辑编译配置</button></div>
          {commands.length > 0 && <details className="fold"><summary>每个文件的构建命令</summary><div className="in">{commands.map((command, index) => <div className="mapline" key={`${command.title}-${index}`}><div><b>{command.outputs.map(item => item.name.trim()).filter(Boolean).join('、') || command.title}</b><div className="mono">{command.workDir || '.'} · {command.command.trim() || '编译命令留空'}</div></div><span className="tag">{!selectedCommands.includes(command) ? '不执行' : mode === 'publish' ? '使用已有产物' : '执行 1 次'}</span></div>)}</div></details>}
        </div></div>
      </section>
      <section className="panel">
        <header className="panel-hd"><div><h2>② 发布计划</h2><div className="sub">发布路径保存在发布配置中；发布节点每次执行时选择，不写入配置</div></div><span className={`tag ${publishing && targets.length ? 'ok' : ''}`}>{publishing && targets.length ? `${targets.length} 份` : '仅编译'}</span></header>
        <div className="panel-bd"><div className="stack">
          <div><div className="row between" style={{ marginBottom: 6 }}><b>发布配置</b><span className="muted tiny">{publishing ? '可多选；不选则只编译' : '仅编译模式不连接发布目标'}</span></div>
            <div className="chips">{servers.map(name => { const count = sharedOf(planSource(name)).length; const on = publishing && targets.includes(name); return <button type="button" key={name} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} disabled={!enabled || !publishing} title={`${count} 个发布文件`} onClick={() => toggleServer(name)}>{on ? <IconCheck size={13} /> : <IconPlus size={13} />}{name}<span className="muted tiny">{count} 文件</span></button>; })}{!servers.length && <span className="hint">没有可用的发布配置</span>}<button type="button" className="btn xs ghost" disabled={!available} title="新建的编译与发布配置添加发布文件后会出现在这里" onClick={createConfig}><IconPlus size={12} />新建发布配置</button></div></div>
          <div><div className="row between" style={{ marginBottom: 6 }}><b>发布节点</b><span className="muted tiny">{publishing ? `已选 ${pickedDevices.length} 台，每台都接收选中的产物` : '仅编译模式不连接发布目标'}</span></div>
            <div className="chips" role="group" aria-label="发布节点">{devices.map(device => { const on = publishing && pickedDevices.includes(device.id); return <button type="button" key={device.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} disabled={!enabled || !publishing} title={device.host} onClick={() => toggleDevice(device.id)}>{on ? <IconCheck size={13} /> : <IconPlus size={13} />}{device.id}{device.host !== device.id && <span className="muted tiny">{device.host}</span>}</button>; })}{!devices.length && <span className="hint">设备库为空，请先到「设备」页添加</span>}</div></div>
          <div className="sep" />
          {planTable}
        </div></div>
      </section>
      <section className="panel">
        <header className="panel-hd"><div><h2>③ 执行检查</h2></div></header>
        <div className="panel-bd"><div className="stack">
          <div className="kpis mini"><div className="kpi"><span>编译产物</span><b>{files.length}</b></div><div className="kpi"><span>发布节点</span><b>{selectedDevices.length}</b></div><div className="kpi"><span>有效映射</span><b>{included.length}</b></div></div>
          <div className="kv"><div><span>项目目录</span><b className="mono">{String(profile?.projectPath || '未指定')}</b></div><div><span>构建分支</span><b>{String(profile?.branch || '未设置')}</b></div><div><span>执行模式</span><b>{modeDetail[mode]}</b></div></div>
          {waitingProfiles ? <div className="note warn" role="status">正在读取发布配置，完成前不能开始执行。</div> : publishing && targets.length ? <div className="note ok">选中的编译产物与发布映射已校验。</div> : <div className="note">本次未选择发布配置，不会进行远端文件覆盖。</div>}
          <div>
            <div className="switchrow"><div><b>编译前更新源码</b><small>强制回滚编译机本地修改并拉取分支；仅编译时生效</small></div><input aria-label="编译前更新源码" type="checkbox" checked={mode !== 'publish' && restore} disabled={!enabled || mode === 'publish'} onChange={e => setRestore(e.target.checked)} /></div>
            <div className="switchrow"><div><b>发布前备份</b><small>在备份目录保留最近 10 份历史副本，不提供自动回滚</small></div><input aria-label="发布前备份" type="checkbox" checked={publishing && backup} disabled={!enabled || !publishing || !targets.length} onChange={e => setBackup(e.target.checked)} /></div>
            <div className="switchrow"><div><b>发布后重启进程</b><small>按配置中各文件的重启设置，结束占用该文件的进程，由宿主守护进程重新拉起；找不到进程不算错误</small></div><input aria-label="发布后重启进程" type="checkbox" checked={publishing && restart} disabled={!enabled || !publishing || !targets.length} onChange={e => setRestart(e.target.checked)} /></div>
          </div>
        </div></div>
        <footer className="panel-ft"><span className="foot-copy">{readyNote}</span><button type="button" className="btn primary" disabled={!enabled || blocked} onClick={() => void run(submit)}><IconPlay size={16} />{runLabel}</button></footer>
      </section>
    </div>
    {desk && deskDraft && <ReadingDesk kind="build" title="编辑编译配置" subtitle={`${builder} · ${editing?.outputs[0]?.name || '无文件'}`} dirty={deskDirty} confirm={desk.confirm} indexLabel="编译文件" onAskClose={() => { if (!deskDirty) discardDesk(); else setDesk({ ...desk, confirm: true }); }} onKeep={() => setDesk({ ...desk, confirm: false })} onDiscard={discardDesk} onSave={() => void run(saveDesk)} indexAction={<button type="button" className="btn xs" onClick={() => { setDeskCommands(old => [...old, { command: '', workDir: '.', outputs: [{ name: '', path: '' }] }]); setDesk({ file: deskCommands.length, confirm: false }); setDeskDirty(true); }}><IconPlus size={12} />添加</button>} index={deskCommands.length ? deskCommands.map((command, index) => <button type="button" key={`${command.workDir}-${index}`} className={`index-item ${index === deskFile ? 'on' : ''}`} onClick={() => setDesk({ file: index, confirm: false })}><b>{command.outputs.map(item => item.name.trim()).filter(Boolean).join('、') || '未命名'}</b><small className="mono">{command.outputs[0]?.path || '未填路径'}</small></button>) : <p className="hint" style={{ padding: 12 }}>还没有编译文件</p>}>
      <section className="doc-block"><div className="form c1"><div className="form c2"><label className="field"><span>编译设备</span><select aria-label="编译设备" value={String(deskBuilder?.device || '')} onChange={event => { setDeskDraft(withBuilder(deskDraft, { ...builderOf(deskDraft), device: event.target.value })); setDeskDirty(true); }}>{!deskBuilder?.device && <option value="">未设置</option>}{deskBuilder?.device && !devices.some(device => device.id === deskBuilder.device) ? <option value={String(deskBuilder.device)}>{String(deskBuilder.device)}</option> : null}{devices.map(device => <option key={device.id} value={device.id}>{device.id}</option>)}</select></label><label className="field"><span>构建分支</span><input aria-label="构建分支" value={String(deskBuilder?.branch || '')} placeholder="main" onChange={event => { setDeskDraft(withBuilder(deskDraft, { ...builderOf(deskDraft), branch: event.target.value })); setDeskDirty(true); }} /></label></div><label className="field"><span>项目目录</span><input aria-label="项目目录" value={String(deskBuilder?.projectPath || '')} placeholder="/srv/codertool" onChange={event => { setDeskDraft(withBuilder(deskDraft, { ...builderOf(deskDraft), projectPath: event.target.value })); setDeskDirty(true); }} /></label></div></section>
      {editing ? <section className="doc-block"><div className="doc-kicker"><h3>{editing.outputs.map(item => item.name.trim()).filter(Boolean).join('、') || '未命名产物'}</h3><span className="tag">{editing.outputs[0]?.path || '未填路径'}</span></div><div className="form c1">
        {editing.outputs.map((output, outputIndex) => <div className="form c2" key={`${output.name}-${outputIndex}`}><label className="field"><span>产物名称</span><input aria-label={`产物名称 ${outputIndex + 1}`} value={output.name} placeholder="agent" onChange={event => patchCommand(deskFile, { outputs: editing.outputs.map((item, index) => index === outputIndex ? { ...item, name: event.target.value } : item) })} /></label><label className="field"><span>产物路径</span><input aria-label={`产物路径 ${outputIndex + 1}`} value={output.path} placeholder="bin/agent" onChange={event => patchCommand(deskFile, { outputs: editing.outputs.map((item, index) => index === outputIndex ? { ...item, path: event.target.value } : item) })} /></label></div>)}
        <label className="field"><span>工作目录</span><input aria-label="工作目录" value={editing.workDir} placeholder="." onChange={event => patchCommand(deskFile, { workDir: event.target.value })} /></label>
        <label className="field"><span>构建命令</span><textarea className="tall" aria-label="构建命令" value={editing.command} placeholder="go build …" onChange={event => patchCommand(deskFile, { command: event.target.value })} /><span className="tip field-note">与编译机上执行的命令一致。同一条命令可以对应多份产物。</span></label>
        <div className="row"><button type="button" className="btn xs ghost danger" onClick={() => { setDeskCommands(old => old.filter((_, index) => index !== deskFile)); setDesk({ file: Math.max(0, deskFile - 1), confirm: false }); setDeskDirty(true); }}>删除此文件</button><button type="button" className="btn xs" onClick={() => patchCommand(deskFile, { outputs: [...editing.outputs, { name: '', path: '' }] })}><IconPlus size={12} />添加产物</button></div></div>
      </section> : <p className="hint">这份配置还没有编译文件。</p>}
    </ReadingDesk>}
  </div>;
}
