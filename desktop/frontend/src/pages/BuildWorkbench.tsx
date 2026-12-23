import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { readRegistry } from '../features/configs/model';
import { commandBlanks, commandDraftError, commandTitle, commandsFromFiles, filesFromCommands, type BuildCommandDraft } from '../features/compile-command';
import { addPublishFiles, dropUnsavedFiles, ensurePublishFiles, extractShared, mutableNodes, mutableShared, nameOnly, ownSettingCount, publishDraftError, publishFormErrors, resolvePublish, seedPublishRows, settingErrors, sharedOf, type PublishForm, type PublishNode as ServerNode, type SharedFile } from '../features/publish-nodes';
import { ReadingDesk } from '../components/ReadingDesk';
import { ControlledDialog } from '../components/Prototype';
import { call, type Device } from '../bridge';
import { IconCheck, IconClose, IconDoc, IconEdit, IconFolder, IconMonitor, IconPlay, IconPlus, IconSearch, IconTrash } from '../icons';

type Profile = Record<string, unknown>;
type NodeForm = PublishForm & { config: string; query: string; tried: boolean };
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
};
const builderOf = (value: Profile): Profile => value.builder && typeof value.builder === 'object' ? value.builder as Profile : value;
const withBuilder = (source: Profile, builder: Profile): Profile => source.builder && typeof source.builder === 'object' ? { ...source, builder } : builder;
const nodesOf = (value: Profile): ServerNode[] => ((value.server && typeof value.server === 'object' ? (value.server as Profile).nodes : value.nodes) || []) as ServerNode[];
const buildCommands = (value?: Profile) => commandsFromFiles(value?.files as unknown[] | undefined).map((command, index) => ({ ...command, title: commandTitle(command, index) }));
const outputNames = (value?: Profile) => buildCommands(value).flatMap(command => command.outputs.map(item => item.name.trim()).filter(Boolean));
const buildModes = [
  { id: 'both', label: '编译并发布' },
  { id: 'compile', label: '仅编译' },
  { id: 'publish', label: '仅发布' }
] as const;
const modeDetail: Record<string, string> = { both: '编译并发布', compile: '仅编译', publish: '仅发布（使用编译机已有产物）' };
type BuildMode = (typeof buildModes)[number]['id'];

export function BuildWorkbench({ available, enabled, devices, run, start, confirm, ask, bindGuard, createConfig }: Props) {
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
  const [serverProfiles, setServerProfiles] = useState<Record<string, Profile>>({});
  const [mode, setMode] = useState<BuildMode>('both');
  const [restore, setRestore] = useState(false);
  const [backup, setBackup] = useState(true);
  const [restart, setRestart] = useState(true);
  const [restartChoice, setRestartChoice] = useState<Record<string, boolean>>({});
  const [planDrafts, setPlanDrafts] = useState<Record<string, Profile>>({});
  const generation = useRef(0);
  const planDirty = Object.keys(planDrafts);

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

  const targetKey = targets.join('\n');
  useEffect(() => { setRestartChoice({}); }, [targetKey]);

  const selectBuilder = async (name: string) => {
    if (deskDirty) {
      const choice = await ask('有未保存的配置修改', '切换编译配置会放弃当前草稿。', [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并切换', kind: 'danger' }]);
      if (choice !== 'discard') return;
      setDeskDirty(false);
      setDesk(null);
    }
    syncPublish(files, false);
    if (!name) { setBuilder(''); setEnvelope(undefined); setProfile(undefined); setFiles([]); return; }
    const value = (await call<{ profile: Profile }>('profiles.read', { name })).profile;
    setBuilder(name);
    setEnvelope(value);
    setProfile(builderOf(value));
    setFiles([]);
  };
  useEffect(() => {
    bindGuard(async () => {
      if (!deskDirty && !planDirty.length) return true;
      const choice = await ask('有未保存的配置修改', `${deskDirty ? '编译配置' : planDirty.join('、')}有未保存的修改。离开会放弃这些草稿。`, [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并离开', kind: 'danger' }]);
      if (choice !== 'discard') return false;
      setDeskDirty(false);
      setDesk(null);
      setDeskDraft(null);
      setPlanDrafts({});
      return true;
    });
    return () => bindGuard(null);
  });
  const planSource = (name: string) => planDrafts[name] || serverProfiles[name] || {};
  const editNodes = (name: string, change: (nodes: ServerNode[]) => void) => {
    setPlanDrafts(old => {
      const draft = structuredClone(old[name] || serverProfiles[name] || {});
      change(mutableNodes(draft));
      return { ...old, [name]: draft };
    });
  };
  const editDraft = (name: string, change: (draft: Profile) => void) => {
    setPlanDrafts(old => {
      const draft = structuredClone(old[name] || serverProfiles[name] || {});
      change(draft);
      return { ...old, [name]: draft };
    });
  };
  const editShared = (name: string, file: string, patch: Partial<SharedFile>) => {
    editDraft(name, draft => { const item = mutableShared(draft).find(entry => entry.name === file); if (item) Object.assign(item, patch); });
  };
  // Match saved values by device and file name; indexes shift once nodes are removed.
  const savedNode = (name: string, device: string) => nodesOf(serverProfiles[name] || {}).find(node => node.device === device);
  const savedShared = (name: string, file: string) => sharedOf(serverProfiles[name] || {}).find(item => item.name === file);
  const sharedCellDirty = (name: string, file: SharedFile, key: 'stage' | 'path' | 'backupPath') => {
    if (!planDrafts[name]) return false;
    const saved = savedShared(name, file.name);
    return !saved || String(saved[key] || '') !== String(file[key] || '');
  };
  // Adds or rolls back the publish entries of artifacts picked on the left. Saved entries are never removed.
  const syncPublish = (names: string[], on: boolean, configs = targets) => {
    if (!names.length || !configs.length) return;
    setPlanDrafts(old => {
      const next = { ...old };
      for (const config of configs) {
        const saved = serverProfiles[config];
        if (!saved) continue;
        const draft = structuredClone(old[config] || saved);
        if (on) { if (!ensurePublishFiles(draft, names)) continue; } else dropUnsavedFiles(draft, saved, names);
        if (JSON.stringify(draft) === JSON.stringify(saved)) delete next[config];
        else next[config] = draft;
      }
      return next;
    });
  };
  const [nodeForm, setNodeForm] = useState<NodeForm | null>(null);
  const openNodeForm = (config: string, node: number | null = null) => {
    const nodes = nodesOf(planSource(config));
    const declared = node === null ? [] : (nodes[node]?.files || []).map(file => file.name);
    const choices = [...new Set([...sharedOf(planSource(config)).map(file => file.name), ...outputNames(profile)])];
    setNodeForm({ config, node, device: node === null ? '' : nodes[node]?.device || '', query: '', tried: false, rows: seedPublishRows(choices, declared, files) });
  };
  const patchNodeRow = (name: string, on: boolean) => setNodeForm(old => old && { ...old, rows: { ...old.rows, [name]: on } });
  const submitNodeForm = () => {
    if (!nodeForm) return;
    if (publishFormErrors(nodeForm, nodesOf(planSource(nodeForm.config)), devices).messages.length) { setNodeForm({ ...nodeForm, tried: true }); return; }
    const form = nodeForm;
    setPlanDrafts(old => {
      const draft = structuredClone(old[form.config] || serverProfiles[form.config] || {});
      addPublishFiles(draft, form);
      return { ...old, [form.config]: draft };
    });
    setNodeForm(null);
  };
  const removeNode = async (config: string, index: number) => {
    const nodes = nodesOf(planSource(config));
    const node = nodes[index];
    const lastNote = nodes.length === 1 ? '这是该配置的最后一个节点，后端要求至少一个节点，移除后需要再添加一个才能保存。' : '';
    const choice = await ask('移除发布节点', `从 ${config} 中移除节点 ${node.device} 及其 ${(node.files || []).length} 条文件映射？${lastNote}保存配置后才写回文件，不会改动设备库。`, [{ value: 'cancel', label: '取消' }, { value: 'remove', label: '移除', kind: 'danger' }]);
    if (choice === 'remove') editNodes(config, list => { list.splice(index, 1); });
  };
  const toggleNodeFile = async (config: string, nodeIndex: number, file: string) => {
    const node = nodesOf(planSource(config))[nodeIndex];
    const fileIndex = (node.files || []).findIndex(item => item.name === file);
    if (fileIndex < 0) { editNodes(config, list => { list[nodeIndex].files = [...(list[nodeIndex].files || []), { name: file }]; }); return; }
    if ((node.files || []).length > 1) { editNodes(config, list => { list[nodeIndex].files.splice(fileIndex, 1); }); return; }
    const choice = await ask('移除最后一个文件', `${node.device} 只剩 ${file} 一个发布文件。节点没有文件无法保存，会连同节点一起移除。`, [{ value: 'cancel', label: '取消' }, { value: 'remove', label: '移除节点', kind: 'danger' }]);
    if (choice === 'remove') editNodes(config, list => { list.splice(nodeIndex, 1); });
  };
  const switchToShared = (config: string, nodeIndex: number, file: string) => {
    editDraft(config, draft => {
      const node = mutableNodes(draft)[nodeIndex];
      if (!mutableShared(draft).some(item => item.name === file)) {
        const own = node.files.find(item => item.name === file);
        if (own) mutableShared(draft).push({ name: file, stage: own.stage || '', path: own.path || '', ...(own.backupPath ? { backupPath: own.backupPath } : {}), restart: own.restart !== false });
      }
      node.files = node.files.map(item => item.name === file ? { name: file } : item);
    });
  };
  const removeShared = async (config: string, file: string) => {
    const users = nodesOf(planSource(config)).filter(node => (node.files || []).some(item => item.name === file && nameOnly(item)));
    if (users.length) {
      const emptied = users.filter(node => node.files.length === 1).map(node => node.device);
      const note = emptied.length ? `其中 ${emptied.join('、')} 只发布这一个文件，会连同节点一起移除。` : '';
      const choice = await ask('移除公共发布路径', `${users.length} 个节点使用 ${file} 的公共发布路径，移除后这些节点不再发布 ${file}。${note}`, [{ value: 'cancel', label: '取消' }, { value: 'remove', label: '移除', kind: 'danger' }]);
      if (choice !== 'remove') return;
    }
    editDraft(config, draft => {
      const owner = mutableShared(draft);
      owner.splice(owner.findIndex(item => item.name === file), 1);
      const nodes = mutableNodes(draft);
      nodes.forEach(node => { node.files = (node.files || []).filter(item => item.name !== file || !nameOnly(item)); });
      nodes.splice(0, nodes.length, ...nodes.filter(node => node.files.length));
    });
  };
  const savePlan = async () => {
    for (const [name, draft] of Object.entries(planDrafts)) {
      const message = publishDraftError(name, draft);
      if (message) throw Error(message);
    }
    for (const [name, draft] of Object.entries(planDrafts)) {
      const next = name === builder && envelope && draft.server ? { ...envelope, server: draft.server } : draft;
      await call('profiles.save', { name, profile: next });
      setServerProfiles(old => ({ ...old, [name]: next }));
      if (name === builder) setEnvelope(next);
      setPlanDrafts(old => { const rest = { ...old }; delete rest[name]; return rest; });
    }
  };
  const discardPlan = async () => {
    const choice = await ask('放弃未保存的修改', `以下配置的草稿修改将被丢弃：${planDirty.join('、')}。`, [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃修改', kind: 'danger' }]);
    if (choice === 'discard') setPlanDrafts({});
  };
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
  const serverNodes = useMemo(() => publishing ? targets.flatMap(name => { const source = planDrafts[name] || serverProfiles[name] || {}; return nodesOf(source).map(node => ({ ...node, config: name, shared: sharedOf(source) })); }) : [], [publishing, targets, serverProfiles, planDrafts]);
  const mappings = serverNodes.flatMap(node => (node.files || []).map(file => {
    const resolved = resolvePublish(node.shared, file);
    return { name: file.name, path: resolved?.path || '', restart: resolved?.restart, device: node.device, config: node.config, included: files.includes(file.name) && Boolean(resolved) };
  }));
  const included = mappings.filter(item => item.included);
  const restartKey = (item: { config: string; device: string; name: string }) => `${item.config}\n${item.device}\n${item.name}`;
  const restartEnabled = (item: { config: string; device: string; name: string; restart?: boolean }) => {
    const key = restartKey(item);
    return Object.prototype.hasOwnProperty.call(restartChoice, key) ? restartChoice[key] : item.restart !== false;
  };
  const restartCount = included.filter(item => restart && restartEnabled(item)).length;
  const selectedDevices = [...new Set(included.map(item => item.device))];
  const undeclared = serverNodes.flatMap(node => files.filter(name => !(node.files || []).some(file => file.name === name)));
  const defaultBuilder = useMemo(() => {
    const registry = readRegistry(localStorage).state;
    return builders.find(name => registry.defaults.build === (registry.diskIds[name] || `disk:${name}`)) || '';
  }, [builders]);
  const pickFiles = (next: string[]) => {
    if (publishing) {
      syncPublish(files.filter(name => !next.includes(name)), false);
      syncPublish(next.filter(name => !files.includes(name)), true);
    }
    setFiles(next);
  };
  const toggleFile = (name: string) => pickFiles(files.includes(name) ? files.filter(s => s !== name) : [...files, name]);
  const toggleServer = (name: string) => {
    const on = !targets.includes(name);
    syncPublish(files, on, [name]);
    setTargets(on ? [...targets, name] : targets.filter(s => s !== name));
  };
  const changeMode = (next: BuildMode) => {
    if ((next !== 'compile') !== publishing) syncPublish(files, next !== 'compile');
    setMode(next);
  };
  const moveMode = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = buildModes.findIndex(item => item.id === mode);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    changeMode(buildModes[(index + step + buildModes.length) % buildModes.length].id);
  };
  const waitingProfiles = publishing && targets.some(name => !serverProfiles[name]);
  const missingTarget = publishing && !targets.length;
  const action = buildModes.find(item => item.id === mode)?.label || '编译并发布';
  const submit = async () => {
    if (!available) throw new Error('当前后端没有提供编译发布能力；不执行模拟成功操作。');
    if (planDirty.length) throw new Error('发布配置有未保存的修改，请先保存。');
    if (!builder || !files.length || missingTarget || waitingProfiles) return;
    if (mode !== 'publish' && restore) {
      const accepted = await confirm('更新源码会在编译机上执行 git checkout -f，强制丢弃已跟踪文件的本地修改后再拉取分支。确认继续？');
      if (!accepted) return;
    }
    const restartNote = publishing && restartCount ? `，发布后结束 ${restartCount} 个对应进程` : '';
    const detail = mode === 'compile'
      ? `${selectedCommands.length} 条编译命令、${files.length} 个产物，不发布`
      : mode === 'publish'
        ? `不编译，发布 ${files.length} 个已有产物、${targets.length} 份发布配置${restartNote}`
        : `${selectedCommands.length} 条编译命令、${files.length} 个产物、${targets.length} 份发布配置${restartNote}`;
    if (!await confirm(`即将连接真实设备执行${action}：${detail}。确认开始？`)) return;
    await start('build.start', {
      builder,
      files,
      mode,
      restore: mode !== 'publish' && restore,
      servers: publishing ? targets : [],
      backup: publishing && backup,
      restart: publishing && restart && restartCount > 0,
      restarts: publishing ? included.map(item => ({ server: item.config, device: item.device, name: item.name, enable: restart && restartEnabled(item) })) : []
    }, action);
  };
  const runLabel = mode === 'compile' ? '开始编译…' : mode === 'publish' ? '开始发布…' : '编译并发布…';
  const readyNote = !enabled ? '已有任务在运行，完成后可再次开始' : planDirty.length ? '发布配置有未保存的修改，请先保存' : !builder ? '先选择编译配置' : waitingProfiles ? '正在读取发布配置' : mode === 'publish' && !targets.length ? '选择至少一份发布配置' : mode !== 'publish' && !files.length ? '选择至少一个编译产物' : mode === 'both' && !targets.length ? '选择编译产物和发布配置' : mode === 'compile' ? <>编译 <b>{files.length}</b> 个产物</> : mode === 'publish' ? <>发布到 <b>{selectedDevices.length}</b> 台节点 · {included.length} 条映射</> : <>编译 <b>{files.length}</b> 个产物，发布到 <b>{selectedDevices.length}</b> 台节点</>;
  const deskFile = Math.min(desk?.file ?? 0, Math.max(0, deskCommands.length - 1));
  const editing = deskCommands[deskFile];
  const deskBuilder = deskDraft ? builderOf(deskDraft) : undefined;
  const allOutputs = commands.flatMap((command, commandIndex) => command.outputs.map((item, outputIndex) => ({ key: `${commandIndex}-${outputIndex}`, name: item.name.trim(), path: item.path })));
  const overridden = Object.keys(restartChoice).length;
  const cellLabels = { stage: ['阶段', 'app'], path: ['发布目标路径', '/opt/...'], backupPath: ['备份目录', '不备份'] } as const;
  const planTable = !publishing || !targets.length
    ? <div className="empty"><div className="box"><IconFolder size={26} /></div><b>{publishing ? '本次未选择发布配置' : '当前为仅编译'}</b><p>{publishing ? '只编译不发布。勾选发布配置后，这里会列出公共发布路径和各节点要发布的文件。' : '仅编译不连接发布目标。切换到「编译并发布」或「仅发布」后再选择发布配置。'}</p></div>
    : <>
      <table className="tbl node-tbl"><thead><tr><th>文件</th><th>阶段</th><th>发布目标路径</th><th>备份目录</th><th>默认重启</th><th><span className="sr-only">操作</span></th></tr></thead><tbody>
        {targets.map(name => {
          const source = planSource(name);
          const nodes = nodesOf(source);
          const shared = sharedOf(source);
          const mapCount = nodes.reduce((sum, node) => sum + (node.files || []).length, 0);
          const ownCount = ownSettingCount(nodes);
          const freeDevices = devices.filter(device => !nodes.some(node => node.device === device.id)).length;
          const loaded = Boolean(serverProfiles[name]);
          const choices = [...new Set([...shared.map(file => file.name), ...names, ...nodes.flatMap(node => (node.files || []).map(file => file.name))])];
          return <Fragment key={name}>
            <tr className="grp-row"><td colSpan={6}><div className="row between"><span className="row"><IconDoc size={14} />{name}<span className="tag">{source.server ? '组合配置' : '仅发布'}</span></span><span className="row"><span className="muted tiny">{nodes.length} 个节点 · {mapCount} 个发布文件</span>{ownCount > 0 && <button type="button" className="btn xs" disabled={!enabled} title="把各节点单独填写的路径提取到公共发布路径，与公共设置不同的仍保留在节点上" onClick={() => editDraft(name, draft => { extractShared(draft); })}>提取 {ownCount} 条节点路径为公共配置</button>}<button type="button" className="btn xs" disabled={!enabled || !loaded || !freeDevices} title={freeDevices ? undefined : '设备库中的设备都已在本配置中'} onClick={() => openNodeForm(name)}><IconPlus size={12} />添加发布节点</button></span></div></td></tr>
            {!loaded ? <tr><td colSpan={6} className="muted">正在读取配置…</td></tr> : <>
              <tr className="sub-row"><td colSpan={6}>公共发布路径 <span className="muted tiny">各节点共用，节点只需选择发布哪些文件</span></td></tr>
              {!shared.length && <tr><td colSpan={6} className="muted">还没有公共发布路径。勾选左侧编译产物或在节点上选择文件时会自动添加。</td></tr>}
              {shared.map(file => {
                const used = files.includes(file.name);
                const errors = settingErrors(file);
                const users = nodes.filter(node => (node.files || []).some(item => item.name === file.name && nameOnly(item))).length;
                return <tr key={file.name} className={`file-row ${used ? '' : 'unused'} ${savedShared(name, file.name) ? '' : 'is-new'}`}>
                  <td className="mono" title={used ? undefined : '本次未选择此产物，不会发布'}>{file.name}<div className="muted tiny">{users} 个节点</div></td>
                  {(['stage', 'path', 'backupPath'] as const).map(key => <td key={key}><input className={`cell-edit ${errors[key] ? 'invalid' : sharedCellDirty(name, file, key) ? 'dirty' : ''}`} aria-label={`${file.name} 公共${cellLabels[key][0]}`} title={errors[key]} value={String(file[key] || '')} placeholder={cellLabels[key][1]} disabled={!enabled} onChange={event => editShared(name, file.name, { [key]: event.target.value })} /></td>)}
                  <td><input type="checkbox" aria-label={`${file.name} 默认发布后重启`} checked={file.restart !== false} disabled={!enabled} onChange={event => editShared(name, file.name, { restart: event.target.checked })} /></td>
                  <td><button type="button" className="btn xs ghost danger icon-only" aria-label={`移除 ${file.name} 公共发布路径`} title="移除公共发布路径" disabled={!enabled} onClick={() => void run(() => removeShared(name, file.name))}><IconClose size={12} /></button></td>
                </tr>;
              })}
              <tr className="sub-row"><td colSpan={6}>发布节点 <span className="muted tiny">点文件切换是否发布到该节点</span></td></tr>
              {!nodes.length ? <tr><td colSpan={6}><div className="row between"><span className="muted">该配置还没有发布节点，保存前至少添加一个。</span><button type="button" className="btn xs primary" disabled={!enabled || !freeDevices} onClick={() => openNodeForm(name)}><IconPlus size={12} />添加发布节点</button></div></td></tr> : nodes.map((node, nodeIndex) => {
                const device = devices.find(item => item.id === node.device);
                const isNew = !savedNode(name, node.device);
                return <tr key={`${node.device}-${nodeIndex}`} className={`node-row ${isNew ? 'is-new' : ''}`}><td colSpan={6}>
                  <div className="row between">
                    <span className="row"><IconMonitor size={14} /><b>{node.device || '未选择设备'}</b><span className="muted tiny">{device ? device.host : '设备库中不存在'}</span>{isNew && <span className="tag warn">新增</span>}{!(node.files || []).length && <span className="tag warn">未选择文件</span>}</span>
                    <button type="button" className="btn xs ghost danger icon-only" aria-label={`移除节点 ${node.device}`} title="移除节点" disabled={!enabled} onClick={() => void run(() => removeNode(name, nodeIndex))}><IconTrash size={13} /></button>
                  </div>
                  <div className="chips node-files">{choices.map(file => {
                    const entry = (node.files || []).find(item => item.name === file);
                    const own = entry && !nameOnly(entry);
                    const fresh = entry && !savedNode(name, node.device)?.files?.some(saved => saved.name === file);
                    const resolved = entry && resolvePublish(shared, entry);
                    const title = !entry ? `发布到 ${node.device}` : own ? `节点单独路径 ${entry.path}` : resolved ? resolved.path || '公共发布路径未填写' : '公共发布路径中没有这个文件';
                    return <span key={file} className="row node-file">
                      <button type="button" className={`chip ${entry ? 'on' : 'off'} ${files.includes(file) ? '' : 'unused'} ${fresh ? 'fresh' : ''}`} aria-pressed={Boolean(entry)} aria-label={`${node.device} 发布 ${file}`} title={title} disabled={!enabled} onClick={() => void run(() => entry ? toggleNodeFile(name, nodeIndex, file) : Promise.resolve(editDraft(name, draft => addPublishFiles(draft, { node: nodeIndex, device: node.device, rows: { [file]: true } }))))}>{entry ? <IconCheck size={12} /> : <IconPlus size={12} />}{file}{own && <span className="tag warn">节点路径</span>}</button>
                      {own && <button type="button" className="btn xs ghost" title={`改为使用公共发布路径，不再使用 ${entry.path}`} disabled={!enabled} onClick={() => switchToShared(name, nodeIndex, file)}>改用公共</button>}
                    </span>;
                  })}</div>
                </td></tr>;
              })}
            </>}
          </Fragment>;
        })}
      </tbody></table>
      {undeclared.length > 0 && <div className="note warn"><b>{undeclared.length} 个文件会被跳过</b>：选中的编译产物没有发布到这些节点。在节点行点对应文件即可加上。</div>}
    </>;
  const nodeDialog = (() => {
    if (!nodeForm) return null;
    const nodes = nodesOf(planSource(nodeForm.config));
    const isNew = nodeForm.node === null;
    const errors = publishFormErrors(nodeForm, nodes, devices);
    const shown = nodeForm.tried ? errors : { messages: [] as string[] };
    const query = nodeForm.query.trim().toLowerCase();
    const matches = devices.filter(device => !query || device.id.toLowerCase().includes(query) || device.host.toLowerCase().includes(query));
    const declared = isNew ? [] : (nodes[nodeForm.node!]?.files || []).map(file => file.name);
    const rowNames = Object.keys(nodeForm.rows);
    const picked = rowNames.filter(name => nodeForm.rows[name]).length;
    const shared = sharedOf(planSource(nodeForm.config));
    const combined = Boolean(planSource(nodeForm.config).server);
    return <ControlledDialog title={isNew ? '添加发布节点' : `为 ${nodeForm.device} 添加文件`} onClose={() => setNodeForm(null)}>
      <div className="modal-bd publish-node-form">
        <p className="hint">写入 {nodeForm.config}{combined ? ' 的发布部分' : ''}，保存配置后生效。</p>
        {isNew ? <div className="field">
          <span>发布设备</span>
          <label className="device-search-box"><IconSearch size={14} /><input aria-label="搜索发布设备" value={nodeForm.query} placeholder="搜索设备名称或主机地址" onChange={event => setNodeForm({ ...nodeForm, query: event.target.value })} /></label>
          <div className="device-pick-list" role="radiogroup" aria-label="发布设备">
            {matches.map(device => { const used = nodes.some(node => node.device === device.id); return <label key={device.id} className={`device-pick ${nodeForm.device === device.id ? 'on' : ''} ${used ? 'used' : ''}`}><input type="radio" name="publish-node-device" disabled={used} checked={nodeForm.device === device.id} onChange={() => setNodeForm({ ...nodeForm, device: device.id })} /><b>{device.id}</b><span className="muted">{device.host}</span>{used && <span className="tag">已在本配置中</span>}</label>; })}
            {!matches.length && <p className="hint">{devices.length ? '没有匹配的设备。' : '设备库为空。'}</p>}
          </div>
          <p className="hint">来自设备库。同一配置中每台设备只能出现一次；需要新设备请先到「设备」页添加。</p>
        </div> : <div className="kv"><div><span>发布设备</span><b>{nodeForm.device} <span className="muted">{devices.find(device => device.id === nodeForm.device)?.host || ''}</span></b></div><div><span>已声明文件</span><b>{declared.join('、') || '无'}</b></div></div>}
        <div className="row between publish-node-files-hd"><b>发布文件</b><span className="muted tiny">产物来自编译配置 {builder}</span></div>
        {rowNames.length ? <table className="tbl nf-tbl"><thead><tr><th><span className="sr-only">选择</span></th><th>产物</th><th>公共发布路径</th></tr></thead><tbody>
          {rowNames.map(name => { const on = nodeForm.rows[name]; const common = shared.find(item => item.name === name); return <tr key={name} className={on ? '' : 'off'}>
            <td><input type="checkbox" aria-label={`发布 ${name}`} checked={on} onChange={event => patchNodeRow(name, event.target.checked)} /></td>
            <td className="mono"><b>{name}</b>{!files.includes(name) && <div className="muted tiny">本次未选</div>}</td>
            <td className="mono">{common ? common.path || <span className="muted">未填写</span> : <span className="muted">尚未配置，加入后在公共发布路径中填写</span>}</td>
          </tr>; })}
        </tbody></table> : <p className="hint">编译配置中的产物都已发布到这台设备。</p>}
        <p className="hint">阶段、发布路径、备份目录和重启使用本配置的公共发布路径，节点只选择发布哪些文件。</p>
        <div aria-live="polite">{shown.messages.length > 0 && <div className="note danger">{shown.messages.slice(0, 3).map(message => <div key={message}>{message}</div>)}</div>}</div>
      </div>
      <div className="modal-ft"><button type="button" className="btn" onClick={() => setNodeForm(null)}>取消</button><button type="button" className="btn primary" disabled={!picked || (isNew && !nodeForm.device)} onClick={submitNodeForm}><IconPlus size={14} />{isNew ? `加入发布计划（${picked} 个文件）` : `添加 ${picked} 个文件`}</button></div>
    </ControlledDialog>;
  })();
  return <div className="v10 v10-page build-v10">
    {deskDirty && <div className="savebar" role="status"><b>{builder || '编译配置'}有未保存修改</b><span>离开本页或切换配置会放弃草稿。</span><div className="inline-flex"><button type="button" className="btn sm" onClick={discardDesk}>放弃修改</button><button type="button" className="btn sm primary" onClick={() => void run(saveDesk)}>保存配置</button></div></div>}
    {planDirty.length > 0 && <div className="savebar" role="status"><b>{planDirty.join('、')}有未保存修改</b><span>保存时逐份写回对应的发布配置文件。</span><div className="inline-flex"><button type="button" className="btn sm" onClick={() => void run(discardPlan)}>放弃修改</button><button type="button" className="btn sm primary" disabled={!enabled} onClick={() => void run(savePlan)}>保存配置</button></div></div>}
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
        <header className="panel-hd"><div><h2>② 发布计划</h2><div className="sub">发布路径在每份配置的公共发布路径中维护，节点只选择发布哪些文件；勾选编译产物会自动加到各节点，保存时逐份写回</div></div><span className={`tag ${publishing && targets.length ? 'ok' : ''}`}>{publishing && targets.length ? `${targets.length} 份` : '仅编译'}</span></header>
        <div className="panel-bd"><div className="stack">
          <div><div className="row between" style={{ marginBottom: 6 }}><b>发布配置</b><span className="muted tiny">{publishing ? '可多选；不选则只编译' : '仅编译模式不连接发布目标'}</span></div>
            <div className="chips">{servers.map(name => { const nodes = nodesOf(planSource(name)); const on = publishing && targets.includes(name); return <button type="button" key={name} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} disabled={!enabled || !publishing} title={`${nodes.length} 个发布节点 · ${nodes.reduce((sum, node) => sum + (node.files || []).length, 0)} 条映射`} onClick={() => toggleServer(name)}>{on ? <IconCheck size={13} /> : <IconPlus size={13} />}{name}<span className="muted tiny">{nodes.length} 节点</span></button>; })}{!servers.length && <span className="hint">没有可用的发布配置</span>}<button type="button" className="btn xs ghost" disabled={!available} title="新建的编译与发布配置添加发布节点后会出现在这里" onClick={createConfig}><IconPlus size={12} />新建发布配置</button></div></div>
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
            <div className="switchrow"><div><b>发布后重启进程</b><small>结束占用该文件的进程，由宿主守护进程重新拉起；找不到进程不算错误</small></div><input aria-label="发布后重启进程" type="checkbox" checked={publishing && restart} disabled={!enabled || !publishing || !targets.length} onChange={e => setRestart(e.target.checked)} /></div>
          </div>
          {publishing && included.length > 0 && <details className="fold"><summary>逐文件重启覆盖（{overridden} 项已覆盖）</summary><div className="in">{restart ? included.map((item, i) => <label className="switchrow" key={`${item.config}-${item.device}-${item.name}-${i}`}><div><b className="mono">{item.device} / {item.name}</b><small>{item.path}{item.restart === undefined ? ' · 配置未声明，默认重启' : item.restart === false ? ' · 配置已关闭重启' : ' · 配置已开启重启'}</small></div><input type="checkbox" aria-label={`覆盖 ${item.device} / ${item.name} 重启`} checked={restartEnabled(item)} disabled={!enabled} onChange={() => { const key = restartKey(item); setRestartChoice(old => ({ ...old, [key]: !restartEnabled(item) })); }} /></label>) : <p className="hint">已关闭「发布后重启进程」，逐文件设置暂不生效。</p>}</div></details>}
        </div></div>
        <footer className="panel-ft"><span className="foot-copy">{readyNote}</span><button type="button" className="btn primary" disabled={!enabled || !builder || !files.length || missingTarget || waitingProfiles || planDirty.length > 0} onClick={() => void run(submit)}><IconPlay size={16} />{runLabel}</button></footer>
      </section>
    </div>
    {nodeForm && nodeDialog}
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
