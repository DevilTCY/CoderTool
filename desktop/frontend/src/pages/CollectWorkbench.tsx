import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogDateTimePicker } from '../components/LogDateTimePicker';
import { ReadingDesk } from '../components/ReadingDesk';
import { ControlledDialog } from '../components/Prototype';
import { localDateTime, defaultLogRange } from '../features/atlas-time';
import { applyFileRule, fileRuleFromLog, isBuiltinLogType, loadFileRules, logFromFileRule, missingBuiltinRules, storeFileRules, upsertFileRule, type FileRule } from '../features/file-rules';
import { defaultNodeLogs } from '../features/log-node';
import { IconCheck, IconClose, IconCopy, IconEdit, IconEye, IconFolder, IconKey, IconList, IconMonitor, IconPlay, IconPlus, IconShield, IconTrash, IconUpload, IconWarning } from '../icons';
import { chooseDirectory, timeValue, validateRange, type Config, type Device, type LogSource, type NodeConfig, type Status, type Task, type View } from '../bridge';

const logDirStorageKey = 'logsTool.logDirs';
const builtinTypes = ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker'];
const defaultPatterns = ['*.log', '*.log.[0-9]', '*.log.*.gz'];
const remoteFallback = '/usr/local/appdata/normal/log';

type Ask = (title: string, message: string, actions: { value: string; label: string; kind?: 'primary' | 'danger' }[]) => Promise<string>;
type Props = {
  nodes: Config['nodes']; statuses: Record<string, Status>; view?: View; devices: Device[];
  enabled: boolean; active?: Task; pageActive: boolean;
  run: <T>(operation: () => Promise<T>) => Promise<T | undefined>;
  start: (method: string, params: unknown, kind: string) => Promise<void>;
  probeNode: (alias: string) => Promise<void>;
  installNodeKey: (alias: string) => Promise<void>;
  saveDevices: (devices: Device[]) => Promise<void>;
  selectConfig: (name: string) => Promise<void>;
  saveConfig: (config: Config) => Promise<unknown>;
  createConfig: (prefix: string, config: Config) => Promise<unknown>;
  renameConfig: (name: string, prefix: string) => Promise<unknown>;
  deleteConfig: (name: string) => Promise<unknown>;
  setDefaultConfig: (name: string) => Promise<unknown>;
  importConfig: () => Promise<unknown>;
  ask: Ask;
  bindGuard: (guard: (() => Promise<boolean>) | null) => void;
};

function uniqueDirs(values: unknown[]) {
  return [...new Set(values.map(item => String(item || '').trim()).filter(Boolean))].slice(0, 12);
}
function readLogDirs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(logDirStorageKey) || '[]');
    return Array.isArray(parsed) ? uniqueDirs(parsed) : [];
  } catch {
    return [];
  }
}
function rememberLogDir(dir: string, current = readLogDirs()) {
  const next = uniqueDirs([dir, ...current]);
  if (!next.length) return current;
  try { localStorage.setItem(logDirStorageKey, JSON.stringify(next)); } catch { /* 历史只存在本机。 */ }
  return next;
}
function cloneConfig(config?: Config): Config | null {
  if (!config) return null;
  return { ...structuredClone(config), nodes: (config.nodes || []).map(node => ({ ...structuredClone(node), logs: structuredClone(node.logs || []) })) };
}
function ruleLabel(name: string) {
  return name.replace(/\.ya?ml$/i, '').replace(/\.(log|logger)$/i, '');
}
function isBuiltin(type: string) {
  return isBuiltinLogType(type);
}
function readStoredFileRules() {
  try { return loadFileRules(localStorage); } catch { return loadFileRules({ getItem: () => null }); }
}
function blankLog(directory: string): LogSource {
  return { type: 'custom-log', directory, patterns: ['*.log'], timestampRegex: '', timestampLayout: '', localName: '{alias}-{type}-{name}' };
}

export function CollectWorkbench({ nodes, statuses, view, devices, enabled, active, pageActive, run, start, probeNode, installNodeKey, saveDevices, selectConfig, saveConfig, createConfig, renameConfig, deleteConfig, setDefaultConfig, importConfig, ask, bindGuard }: Props) {
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [output, setOutput] = useState('');
  const [initialRange] = useState(defaultLogRange);
  const [from, setFrom] = useState(initialRange.start);
  const [to, setTo] = useState(initialRange.end);
  const [range, setRange] = useState('10m');
  const [preview, setPreview] = useState(false);
  const [history, setHistory] = useState(readLogDirs);
  const [draft, setDraft] = useState<Config | null>(null);
  const [dirty, setDirty] = useState(false);
  const [desk, setDesk] = useState<{ node: number; type: number; confirm: boolean } | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [fileRules, setFileRules] = useState(readStoredFileRules);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [ruleNote, setRuleNote] = useState<{ key: string; text: string } | null>(null);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [deviceDraft, setDeviceDraft] = useState({ id: '', host: '', port: 22 });
  const [ruleDialog, setRuleDialog] = useState<null | 'new' | 'rename'>(null);
  const [ruleOut, setRuleOut] = useState('');
  useEffect(() => {
    const next = (view?.config.outputDir || '').trim();
    setOutput(next);
    setPicks({});
    setPreview(false);
    setDesk(null);
    setDirty(false);
    setDraft(cloneConfig(view?.config));
    if (next) setHistory(rememberLogDir(next));
  }, [view?.name]);
  useEffect(() => {
    if (!pageActive) return;
    bindGuard(async () => {
      if (!dirty) return true;
      const choice = await ask('有未保存的配置修改', '日志采集规则有未保存的修改。离开会放弃这些草稿。', [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并离开', kind: 'danger' }]);
      if (choice !== 'discard') return false;
      setDirty(false);
      setDraft(cloneConfig(view?.config));
      setDesk(null);
      return true;
    });
    return () => bindGuard(null);
  });
  const source = draft || cloneConfig(view?.config);
  const draftNodes = source?.nodes || nodes;
  const chooseOutput = (dir: string) => {
    const next = dir.trim();
    if (!next) return;
    setOutput(next);
    setHistory(rememberLogDir(next));
    setPreview(false);
  };
  const directories = uniqueDirs([output, ...history]);
  const selected = draftNodes.flatMap(node => (picks[node.alias] || []).filter(type => node.logs.some(log => log.type === type)).map(type => ({ alias: node.alias, type })));
  const setQuickRange = (key: string, minutes: number) => {
    const end = new Date();
    setFrom(localDateTime(new Date(end.getTime() - minutes * 60000)));
    setTo(localDateTime(end));
    setRange(key);
    setPreview(false);
  };
  const safeTime = (value: string) => { try { return timeValue(value); } catch { return ''; } };
  const request = { picks: draftNodes.filter(node => picks[node.alias]?.length).map(node => ({ alias: node.alias, types: (picks[node.alias] || []).filter(type => node.logs.some(log => log.type === type)) })).filter(node => node.types.length), start: safeTime(from), end: safeTime(to), outputDir: output };
  const logFiles = (view?.files || []).filter(file => /\.(log|logger)\.ya?ml$/i.test(file.name));
  const edit = (next: Config) => { setDraft(next); setDirty(true); };
  const patchNode = (index: number, patch: Partial<NodeConfig>) => {
    if (!source) return;
    edit({ ...source, nodes: source.nodes.map((node, i) => i === index ? { ...node, ...patch } : node) });
  };
  const patchLog = (nodeIndex: number, typeIndex: number, patch: Partial<LogSource>) => {
    const node = source?.nodes[nodeIndex];
    if (!node) return;
    patchNode(nodeIndex, { logs: node.logs.map((log, i) => i === typeIndex ? { ...log, ...patch } : log) });
  };
  const discard = () => {
    setDirty(false);
    setDraft(cloneConfig(view?.config));
    setDesk(null);
  };
  const save = async () => {
    if (!source) return;
    const cleaned: Config = { ...source, nodes: source.nodes.map(node => ({ ...node, logs: node.logs.map(log => ({ ...log, patterns: (log.patterns || []).map(pattern => pattern.trim()).filter(Boolean) })) })) };
    const saved = await run(() => saveConfig(cleaned)) as { view?: View } | undefined;
    if (saved === undefined) return;
    setDraft(cloneConfig(saved.view?.config) || cleaned);
    setDirty(false);
    setDesk(null);
  };
  const askClose = () => {
    if (!desk) return;
    if (!dirty) setDesk(null);
    else setDesk({ ...desk, confirm: true });
  };
  const openDesk = (node: number, type = 0) => setDesk({ node, type, confirm: false });
  const switchConfig = async (name: string) => {
    if (dirty) {
      const choice = await ask('有未保存的配置修改', '切换规则会放弃当前草稿。', [{ value: 'stay', label: '继续编辑' }, { value: 'discard', label: '放弃并切换', kind: 'danger' }]);
      if (choice !== 'discard') return;
      setDirty(false);
      setDesk(null);
    }
    await run(() => selectConfig(name));
  };
  const enableAndCollect = async (alias: string, type: string) => {
    if (!source) return;
    const choice = await ask('启用并采集', `节点「${alias}」尚未配置 ${type}。这会把该类型写入当前规则并保存，然后采集一次。`, [{ value: 'cancel', label: '取消' }, { value: 'save', label: '启用并采集', kind: 'primary' }]);
    if (choice !== 'save') return;
    const directory = source.nodes.find(node => node.alias === alias)?.remoteLogDir || source.remoteLogDir || remoteFallback;
    const next: Config = { ...source, nodes: source.nodes.map(node => node.alias === alias ? { ...node, logs: [...node.logs, { type, directory, patterns: [...defaultPatterns], timestampRegex: '', timestampLayout: '' }] } : node) };
    const saved = await run(() => saveConfig(next));
    if (saved === undefined) return;
    setDraft(next);
    setDirty(false);
    setPicks({ [alias]: [type] });
    validateRange(from, to);
    timeValue(from);
    timeValue(to);
    if (!output.trim()) throw Error('请选择本地保存目录');
    await start('logs.startDownload', { picks: [{ alias, types: [type] }], start: safeTime(from), end: safeTime(to), outputDir: output }, '日志采集');
  };
  const node = desk ? source?.nodes[desk.node] : undefined;
  const log = node?.logs[desk?.type ?? -1];
  const currentLabel = view?.name ? ruleLabel(view.name) : '';
  const persistFileRules = (next: FileRule[]) => {
    setFileRules(next);
    try { storeFileRules(localStorage, next); } catch { /* 公共规则留在本次会话；采集配置本身不受影响。 */ }
  };
  const nodeDirectory = () => (node?.remoteLogDir || '').trim() || (source?.remoteLogDir || '').trim() || remoteFallback;
  const noteHere = (text: string) => {
    if (!desk) return;
    setRuleNote({ key: `${desk.node}:${desk.type}`, text });
  };
  const citeFileRule = (rule: FileRule) => {
    if (!source || !node || !desk) return;
    const sameIndex = node.logs.findIndex(item => item.type === rule.type);
    const blank = !!log && (!log.type.trim() || log.type === 'custom-log');
    if (blank && (sameIndex < 0 || sameIndex === desk.type)) {
      patchLog(desk.node, desk.type, { ...applyFileRule(rule), type: rule.type });
      noteHere(`已写入「${rule.type}」。`);
      return;
    }
    if (sameIndex >= 0) {
      noteHere(`已有「${rule.type}」，未覆盖。`);
      return;
    }
    const logs = [...node.logs, logFromFileRule(rule, nodeDirectory())];
    const typeIndex = logs.length - 1;
    patchNode(desk.node, { logs });
    setDesk({ node: desk.node, type: typeIndex, confirm: false });
    setRuleNote({ key: `${desk.node}:${typeIndex}`, text: `已添加「${rule.type}」。` });
  };
  const saveLogAsFileRule = () => {
    if (!log) return;
    const made = fileRuleFromLog(log);
    if (typeof made === 'string') {
      noteHere(made);
      return;
    }
    const saved = upsertFileRule(fileRules, made);
    if (saved.error || !saved.rule) {
      noteHere(saved.error || '没有写入公共规则');
      return;
    }
    persistFileRules(saved.rules);
    noteHere(`已存为公共规则「${saved.rule.type}」。`);
  };
  const visibleNote = desk && ruleNote?.key === `${desk.node}:${desk.type}` ? ruleNote.text : '';
  const addNode = (device?: Device) => {
    if (!source) return;
    const dev = device || devices.find(item => !source.nodes.some(entry => entry.device === item.id)) || devices[0];
    const nextNodes = [...source.nodes, {
      alias: device ? device.id : `节点${source.nodes.length + 1}`,
      device: dev?.id || '',
      host: dev?.host || '',
      port: dev?.port || 22,
      user: dev?.user || 'root',
      timezone: 'Asia/Shanghai',
      remoteLogDir: '',
      logs: []
    }];
    edit({ ...source, nodes: nextNodes });
    setDesk({ node: nextNodes.length - 1, type: 0, confirm: false });
  };
  const openNewRule = () => {
    setRuleName('');
    setRuleOut(output || view?.config.outputDir || '');
    setRuleDialog('new');
  };
  const createRule = async () => {
    if (dirty) throw Error('请先保存或放弃当前修改');
    const name = ruleName.trim();
    if (!name) throw Error('名称不能为空');
    if (!devices.length) throw Error('设备库是空的，不能新建规则。后端不接受一份没有节点的规则。');
    const device = devices[0];
    const directory = view?.config.remoteLogDir || remoteFallback;
    await createConfig(name, { outputDir: ruleOut.trim() || output || view?.config.outputDir || '', remoteLogDir: directory, nodes: [{ alias: device.id, host: device.host, port: device.port || 22, user: device.user || 'root', timezone: 'Asia/Shanghai', device: device.id, remoteLogDir: '', logs: defaultNodeLogs(directory) }] });
    setRuleDialog(null);
    setRulesOpen(false);
  };
  const saveDevice = async () => {
    const id = deviceDraft.id.trim();
    const host = deviceDraft.host.trim();
    if (!id || !host) throw Error('设备 ID 和主机地址不能为空');
    if (!/^[\p{L}\d][\p{L}\d.\-_:]{0,63}$/u.test(id) || id.includes('..')) throw Error('设备名称格式不正确');
    if (devices.some(item => item.id === id)) throw Error('设备 ID 重复');
    if (deviceDraft.port < 1 || deviceDraft.port > 65535) throw Error('SSH 端口范围为 1–65535');
    await saveDevices([...devices, { id, host, port: deviceDraft.port, user: 'root' }]);
    setDeviceOpen(false);
  };
  const validateRun = () => {
    if (dirty) throw Error('规则有未保存的修改，请先保存');
    if (!request.picks.length) throw Error('请至少选择一种日志类型');
    if (!output.trim()) throw Error('请填写本地保存目录');
    validateRange(from, to);
    timeValue(from);
    timeValue(to);
  };
  const ranges: [string, number, string][] = [['10m', 10, '最近 10 分钟'], ['1h', 60, '1 小时'], ['6h', 360, '6 小时'], ['24h', 1440, '24 小时']];
  const pickedNodes = new Set(selected.map(item => item.alias)).size;
  const summary = active ? '已有任务在运行，完成后可再次开始' : selected.length ? <>将采集 <b>{pickedNodes}</b> 个节点的 <b>{selected.length}</b> 项日志</> : '先在左侧选择要采集的日志类型';
  return <div className="v10 v10-page collect-v10">
    {dirty && <div className="savebar" role="status"><IconWarning size={15} /><b>日志采集规则有未保存修改</b><span>离开本页或切换对象会放弃草稿。</span><div className="inline-flex"><button type="button" className="btn sm" onClick={discard}>放弃修改</button><button type="button" className="btn sm primary" onClick={() => void save()}><IconCheck size={14} />保存配置</button></div></div>}
    {!view ? <section className="panel"><div className="panel-bd"><div className="empty"><b>还没有任何采集规则。</b><button type="button" className="btn primary" onClick={openNewRule}><IconPlus size={16} />新建规则</button></div></div></section> : <>
    <div className="row between">
      <div className="row"><label className="muted" htmlFor="log-cfg">采集规则</label><select id="log-cfg" className="picker" style={{ minWidth: 230 }} aria-label="采集规则" disabled={!!active} value={view.name} onChange={event => void switchConfig(event.target.value)}>{logFiles.map(file => <option key={file.name} value={file.name}>{ruleLabel(file.name)}{file.isDefault ? ' · 默认' : ''}</option>)}</select><button type="button" className="btn sm" onClick={() => setRulesOpen(true)}><IconList size={14} />管理规则</button></div>
    </div>
    <div className="grid g-logs fill">
      <section className="panel"><header className="panel-hd"><div><h2>节点与日志类型</h2><div className="sub">点选要采集的日志类型</div></div><button type="button" className="btn sm ghost" disabled={!source} onClick={() => addNode()}><IconPlus size={14} />添加节点</button></header>
        <div className="panel-bd flush logs-device-scroll">{draftNodes.map((item, index) => {
          const chosen = picks[item.alias] || [];
          const state = statuses[item.alias]?.state;
          const linked = devices.find(device => device.id === item.device);
          const missing = builtinTypes.filter(type => !item.logs.some(logItem => logItem.type === type));
          return <div className="nodecard" key={`${item.alias}-${index}`}>
            <div className="nodecard-hd"><div className="id"><span className="ico-box"><IconMonitor size={17} /></span><div><b>{item.alias || '未命名节点'}</b><div className="meta">{item.device || '未关联设备'}{item.device && !linked ? ' · 设备不存在' : ''}{item.device ? ` · ${item.logs.length} 种日志` : ''}{chosen.length > 0 && <> · <span className="picked">已选 {chosen.length}</span></>}</div></div></div>
              <div className="row">{item.logs.length ? <button type="button" className="btn xs ghost" disabled={!!active} onClick={() => setPicks(old => ({ ...old, [item.alias]: chosen.length === item.logs.length ? [] : item.logs.map(logItem => logItem.type) }))}>{chosen.length === item.logs.length ? '取消全选' : '全选'}</button> : null}<button type="button" className="btn xs ghost" disabled={!source} onClick={() => openDesk(index)}><IconEdit size={12} />编辑规则</button></div>
            </div>
            <div className="nodecard-bd">
              {!item.device ? <div className="log-ready"><span className="tag warn">未关联设备</span></div> : !linked ? <div className="log-ready"><span className="tag danger">设备不存在</span><button type="button" className="btn xs" onClick={() => { setDeviceDraft({ id: '', host: '', port: 22 }); setDeviceOpen(true); }}><IconPlus size={12} />新增设备</button></div> : state === 'ready' ? null : <div className="log-ready">{state === 'needs_setup' ? <><span className="tag warn">公钥未安装</span><button type="button" className="btn xs" disabled={!enabled || !item.alias} onClick={() => void run(() => installNodeKey(item.alias))}><IconKey size={12} />安装公钥</button></> : <><span className="tag warn">{state === 'error' ? '连接失败' : '待检测连接'}</span><button type="button" className="btn xs" disabled={!enabled || !item.alias} onClick={() => void run(() => probeNode(item.alias))}><IconShield size={12} />检测连接</button></>}</div>}
              <div className="chips">{item.logs.map(logItem => {
              const on = chosen.includes(logItem.type);
              return <button type="button" key={`${logItem.type}-${logItem.directory}`} className={`chip ${on ? 'on' : ''} ${isBuiltin(logItem.type) ? '' : 'custom'}`} disabled={!!active} aria-pressed={on} onClick={() => setPicks(old => ({ ...old, [item.alias]: on ? chosen.filter(type => type !== logItem.type) : [...chosen, logItem.type] }))}>{on ? <IconCheck size={13} /> : <IconPlus size={13} />}{logItem.type}{isBuiltin(logItem.type) ? '' : ' · 自定义'}</button>;
            })}{!item.logs.length && <span className="hint">该节点还没有日志类型。</span>}</div>
              {missing.length > 0 && <div className="more-types"><span>未启用的内置类型</span>{missing.map(type => <button type="button" key={type} className="linkbtn" disabled={!!active || !enabled} title="启用该类型并立即采集（会修改规则文件）" onClick={() => void run(() => enableAndCollect(item.alias, type))}>{type}</button>)}<span className="muted">· 点击即启用并采集</span></div>}
            </div>
          </div>;
        })}{!draftNodes.length && <div className="empty"><b>当前规则还没有日志节点</b><p>添加节点并关联设备后，再选择要采集的日志类型。</p><button type="button" className="btn primary" onClick={() => addNode()}><IconPlus size={16} />添加节点</button></div>}
        </div>
      </section>
      <section className="panel"><header className="panel-hd"><div><h2>采集参数</h2></div></header>
        <div className="panel-bd"><div className="stack"><div className="field"><span>时间范围</span><div className="seg" role="group" aria-label="时间范围">{ranges.map(([key, minutes, label]) => <button type="button" key={key} className={range === key ? 'on' : ''} onClick={() => setQuickRange(key, minutes)}>{label}</button>)}<button type="button" className={range === 'all' ? 'on' : ''} onClick={() => { setFrom(''); setTo(''); setRange('all'); setPreview(false); }}>不限</button></div><span className="tip field-note">{range === 'custom' ? '已手动指定时间范围' : '点时间框可精确到秒；「此刻」填入本机当前时间'}</span></div>
          <div className="form"><LogDateTimePicker label="开始时间" value={from} change={value => { setRange('custom'); setFrom(value); setPreview(false); }} disabled={!!active} /><LogDateTimePicker label="结束时间" value={to} change={value => { setRange('custom'); setTo(value); setPreview(false); }} disabled={!!active} /></div>
          <label className="field"><span>本地保存目录</span><div className="dir-pick"><select aria-label="本地保存目录" value={output} onChange={event => chooseOutput(event.target.value)}>{!output && <option value="">请选择本地保存目录</option>}{directories.map(dir => <option key={dir} value={dir}>{dir}</option>)}</select><button type="button" className="btn sm" onClick={() => void run(async () => { const directory = await chooseDirectory(); if (directory) chooseOutput(directory); })}><IconFolder size={14} />浏览</button></div></label></div>
          
        </div>
        <footer className="panel-ft"><span className="foot-copy">{summary}</span><div className="btn-row"><button type="button" className="btn ghost" disabled={!selected.length} onClick={() => void run(async () => { validateRun(); setPreview(true); })}><IconEye size={16} />预览计划</button><button type="button" className="btn primary" disabled={!enabled || !selected.length || !!active} onClick={() => void run(async () => { validateRun(); await start('logs.startDownload', request, '日志采集'); })}><IconPlay size={16} />开始采集</button></div></footer>
        {preview && <ControlledDialog wide title="采集计划" onClose={() => setPreview(false)}><div className="modal-bd"><div className="plan"><div><span>采集节点</span><b>{request.picks.length} 个</b></div><div><span>开始时间</span><b>{from ? from.replace('T', ' ') : '不限'}</b></div><div><span>结束时间</span><b>{to ? to.replace('T', ' ') : '不限'}</b></div><div><span>保存位置</span><b>{output || '未设置'}</b></div></div><h4 style={{ margin: 'var(--sp-4) 0 var(--sp-2)', fontSize: 'var(--fs-13)' }}>采集内容</h4><div className="plan-list">{request.picks.map(item => <div key={item.alias}><b>{item.alias}</b><span className="muted">{draftNodes.find(entry => entry.alias === item.alias)?.device}</span><span className="grow" /><span className="muted">{item.types.join('、')}</span></div>)}</div><p className="hint">这里只展示采集计划，不会读取服务器文件。</p></div><div className="modal-ft"><button type="button" className="btn" onClick={() => setPreview(false)}>关闭</button></div></ControlledDialog>}
      </section>
    </div></>}
    {desk && source && <ReadingDesk kind="log" title="编辑采集规则" subtitle={`${currentLabel || '当前规则'} · ${node?.alias || ''} / ${log?.type || '无类型'}`} dirty={dirty} confirm={desk.confirm} listenKeys={!catalogOpen && !deviceOpen && !ruleDialog} indexLabel="节点与类型" onAskClose={askClose} onKeep={() => setDesk({ ...desk, confirm: false })} onDiscard={discard} onSave={() => void save()} indexAction={node ? <button type="button" className="btn xs" onClick={() => { const logs = [...node.logs, blankLog(nodeDirectory())]; patchNode(desk.node, { logs }); setDesk({ node: desk.node, type: logs.length - 1, confirm: false }); }}><IconPlus size={12} />添加类型</button> : <button type="button" className="btn xs" onClick={() => addNode()}><IconPlus size={12} />添加节点</button>} index={source.nodes.length ? source.nodes.map((itemNode, nodeIndex) => <div key={`${itemNode.alias}-${nodeIndex}`}><div className="index-node">{itemNode.alias || '未命名节点'}</div>{itemNode.logs.length ? itemNode.logs.map((itemLog, typeIndex) => <button type="button" key={`${itemLog.type}-${typeIndex}`} className={`index-item ${nodeIndex === desk.node && typeIndex === desk.type ? 'on' : ''}`} onClick={() => setDesk({ node: nodeIndex, type: typeIndex, confirm: false })}><b>{itemLog.type || '未命名类型'}</b><small>{itemLog.directory || '未填目录'}</small></button>) : <p className="hint" style={{ padding: '0 12px' }}>没有日志类型</p>}</div>) : <p className="hint" style={{ padding: 12 }}>还没有节点</p>}>
      {node && <section className="doc-block">
        <div className="doc-kicker"><h3 className="minor">引用公共规则</h3><button type="button" className="btn sm" onClick={() => setCatalogOpen(true)}>管理公共规则</button></div>
        <p className="hint">点名称复制到这台设备。同名不覆盖，改公共规则也不改已保存的节点。</p>
        <div className="chip-row">{fileRules.map(rule => <button type="button" key={rule.id} className="chip" onClick={() => citeFileRule(rule)}>{rule.type}</button>)}{!fileRules.length && <span className="hint">还没有公共规则。</span>}</div>
      </section>}
      {node && log ? <section className="doc-block"><div className="doc-kicker"><h3>{log.type || '未命名类型'}</h3><div className="row">{isBuiltin(log.type) ? <span className="tag">内置</span> : <span className="tag warn">自定义</span>}<button type="button" className="btn xs ghost danger" onClick={() => { const logs = node.logs.filter((_, i) => i !== desk.type); patchNode(desk.node, { logs }); setDesk({ node: desk.node, type: Math.max(0, desk.type - 1), confirm: false }); }}>删除此类型</button></div></div>
        <div className="form c1"><div className="form c2"><label className="field"><span>类型名称</span><input aria-label="类型名称" value={log.type} onChange={event => patchLog(desk.node, desk.type, { type: event.target.value })} /></label><label className="field"><span>日志所在目录</span><input aria-label="日志所在目录" value={log.directory} placeholder="/var/log" onChange={event => patchLog(desk.node, desk.type, { directory: event.target.value })} /></label></div><div className="form c2"><label className="field"><span>时间戳布局</span><input aria-label="时间戳布局" value={log.timestampLayout} placeholder="2006-01-02 15:04:05" onChange={event => patchLog(desk.node, desk.type, { timestampLayout: event.target.value })} /></label>{isBuiltin(log.type) ? <label className="field"><span>本地命名模板</span><input value="内置类型固定命名" disabled /></label> : <label className="field"><span>本地命名模板</span><input aria-label="本地命名模板" value={log.localName || ''} placeholder="{alias}-{type}-{name}" onChange={event => patchLog(desk.node, desk.type, { localName: event.target.value })} /></label>}</div>
        <label className="field"><span>文件匹配规则</span><textarea className="pat" aria-label="文件匹配规则" value={(log.patterns || []).join('\n')} placeholder="*.log" onChange={event => patchLog(desk.node, desk.type, { patterns: event.target.value.split('\n') })} /><span className="tip field-note">每行一条。</span></label>
        <label className="field"><span>时间戳正则</span><textarea className="re" aria-label="时间戳正则" value={log.timestampRegex} placeholder="(?P<ts>…)" onChange={event => patchLog(desk.node, desk.type, { timestampRegex: event.target.value })} /><span className="tip field-note">用命名组 ts 标出时间。留空表示不按时间截取。</span></label></div>
        <div className="inline-flex"><button type="button" className="btn sm" onClick={saveLogAsFileRule}>存为公共规则</button></div>
        {visibleNote && <p className="hint" role="status">{visibleNote}</p>}
      </section> : <p className="hint">{node ? '这个节点还没有日志类型。可以在左侧添加。' : '当前规则还没有节点。'}</p>}
      {node && <section className="doc-block"><div className="doc-kicker"><h3 className="minor">节点</h3><button type="button" className="btn xs ghost danger" onClick={() => void (async () => { const choice = await ask('移除节点', `确定从规则中移除节点 ${node.alias || '未命名节点'} 及其 ${node.logs.length} 种日志类型？`, [{ value: 'cancel', label: '取消' }, { value: 'remove', label: '移除', kind: 'danger' }]); if (choice !== 'remove') return; const nextNodes = source.nodes.filter((_, i) => i !== desk.node); edit({ ...source, nodes: nextNodes }); setDesk({ node: nextNodes.length ? Math.min(desk.node, nextNodes.length - 1) : 0, type: 0, confirm: false }); })()}>移除节点</button></div>
        <div className="identity"><label className="field"><span>节点别名</span><input aria-label="节点别名" value={node.alias} onChange={event => patchNode(desk.node, { alias: event.target.value })} /></label>
          <label className="field"><span>关联设备</span><select aria-label="关联设备" value={node.device || ''} onChange={event => { const device = devices.find(item => item.id === event.target.value); patchNode(desk.node, device ? { device: device.id, host: device.host, port: device.port || 22, user: device.user || 'root' } : { device: event.target.value }); }}>{!node.device && <option value="">未关联</option>}{node.device && !devices.some(device => device.id === node.device) && <option value={node.device}>{node.device}</option>}{devices.map(device => <option key={device.id} value={device.id}>{device.id}</option>)}</select></label>
          <label className="field"><span>时区</span><input aria-label="时区" value={node.timezone} placeholder="Asia/Shanghai" onChange={event => patchNode(desk.node, { timezone: event.target.value })} /></label>
        </div>
        <label className="field"><span>覆盖日志目录</span><input aria-label="覆盖日志目录" value={node.remoteLogDir || ''} placeholder="留空则用全局目录" onChange={event => patchNode(desk.node, { remoteLogDir: event.target.value })} /></label>
      </section>}
    </ReadingDesk>}
    {catalogOpen && <FileRuleDrawer rules={fileRules} onClose={() => setCatalogOpen(false)} onSave={persistFileRules} />}
    {rulesOpen && view && createPortal(<><div className="drawer-scrim" onClick={() => setRulesOpen(false)} /><aside className="drawer" role="dialog" aria-modal="true" aria-label="管理采集规则"><header className="drawer-hd"><div><h3>管理采集规则</h3><div className="sub">当前：{currentLabel || '未打开'}</div></div><button type="button" className="btn sm ghost" aria-label="关闭" onClick={() => setRulesOpen(false)}><IconClose size={16} /></button></header>
      <div className="drawer-bd"><div className="stack">
        <div className="kv"><div><span>当前规则</span><b>{currentLabel}</b></div><div><span>是否为默认</span><b>{view.defaultName === view.name ? '是' : '否'}</b></div><div><span>节点数</span><b>{draftNodes.length} 个</b></div><div><span>日志类型</span><b>{draftNodes.reduce((count, item) => count + item.logs.length, 0)} 种</b></div></div>
        <div className="stack sm">
          <button type="button" className="btn" onClick={openNewRule}><IconPlus size={14} />新建规则</button>
          <button type="button" className="btn" disabled={!source || dirty} onClick={() => void run(async () => { await createConfig(`${ruleLabel(view.name)}-copy`, source!); setRulesOpen(false); })}><IconCopy size={14} />复制当前规则</button>
          <button type="button" className="btn" disabled={dirty} onClick={() => { setRuleName(currentLabel); setRuleDialog('rename'); }}><IconEdit size={14} />重命名当前规则</button>
          <button type="button" className="btn" disabled={view.defaultName === view.name} onClick={() => void run(() => setDefaultConfig(view.name))}><IconCheck size={14} />设为默认规则</button>
          <button type="button" className="btn" disabled={dirty} onClick={() => void run(async () => { await importConfig(); setRulesOpen(false); })}><IconUpload size={14} />导入规则文件</button>
          <button type="button" className="btn danger" disabled={logFiles.length < 2} onClick={() => void run(async () => { const choice = await ask('删除规则', `确定删除 ${currentLabel}？此操作不可撤销。`, [{ value: 'cancel', label: '取消' }, { value: 'delete', label: '删除', kind: 'danger' }]); if (choice !== 'delete') return; await deleteConfig(view.name); setRulesOpen(false); })}><IconTrash size={14} />删除当前规则</button>
        </div>
        <p className="hint">导入只接受日志规则结构（节点别名 / 关联设备 / 日志类型 / 目录 / 匹配规则）。名称不含后缀，后缀由程序补上。</p>
      </div></div>
      <footer className="drawer-ft"><span className="note">共 {logFiles.length} 份规则</span><div className="btn-row end"><button type="button" className="btn" onClick={() => setRulesOpen(false)}>关闭</button></div></footer>
    </aside></>, document.querySelector('.app.atlas') ?? document.body)}
    {deviceOpen && createPortal(<><div className="drawer-scrim" onClick={() => setDeviceOpen(false)} /><aside className="drawer" role="dialog" aria-modal="true" aria-label="新增设备"><header className="drawer-hd"><div><h3>新增设备</h3><div className="sub">保存后停留在当前页面</div></div><button type="button" className="btn sm ghost" aria-label="关闭" onClick={() => setDeviceOpen(false)}><IconClose size={16} /></button></header>
      <div className="drawer-bd">
        <label className="field"><span>设备 ID</span><input aria-label="设备 ID" value={deviceDraft.id} placeholder="例如 edge-c" onChange={event => setDeviceDraft({ ...deviceDraft, id: event.target.value })} /><span className="tip field-note">允许字母、数字、点、连字符、下划线、冒号；不能包含 ..</span></label>
        <label className="field"><span>SSH 主机</span><input aria-label="SSH 主机" value={deviceDraft.host} placeholder="IP 或域名" onChange={event => setDeviceDraft({ ...deviceDraft, host: event.target.value })} /></label>
        <label className="field"><span>SSH 端口</span><input aria-label="SSH 端口" type="number" min={1} max={65535} value={deviceDraft.port} onChange={event => setDeviceDraft({ ...deviceDraft, port: Number(event.target.value) })} /></label>
        <label className="field"><span>SSH 用户</span><input value="root" disabled /><span className="tip field-note">当前仅支持 root 用户</span></label>
        <p className="notice">保存后留在当前页面。要采集它，请把它加入日志规则的节点。</p>
      </div>
      <footer className="drawer-ft"><button type="button" className="btn" onClick={() => setDeviceOpen(false)}>取消</button><button type="button" className="btn primary" onClick={() => void run(saveDevice)}><IconCheck size={14} />保存</button></footer>
    </aside></>, document.querySelector('.app.atlas') ?? document.body)}
    {ruleDialog && <ControlledDialog title={ruleDialog === 'new' ? '新建采集规则' : '重命名规则'} onClose={() => setRuleDialog(null)}><div className="modal-bd"><label className="field"><span>{ruleDialog === 'new' ? '规则名称' : '新的名称'}</span><input aria-label="规则名称" value={ruleName} placeholder="例如 edge" onChange={event => setRuleName(event.target.value)} /><span className="tip field-note">只需填名称，文件后缀由程序补全</span></label>{ruleDialog === 'new' && <label className="field"><span>本地保存目录</span><input aria-label="本地保存目录" value={ruleOut} onChange={event => setRuleOut(event.target.value)} /></label>}{ruleDialog === 'new' && <p className="hint">规则至少包含一个节点。创建时会写入设备库中的第一台设备及其内置日志类型。</p>}{ruleDialog === 'rename' && <p className="notice warn">重命名不会改动规则内容。</p>}</div><div className="modal-ft"><button type="button" className="btn" onClick={() => setRuleDialog(null)}>取消</button><button type="button" className="btn primary" onClick={() => void run(async () => { if (ruleDialog === 'new') await createRule(); else { if (!view || !ruleName.trim()) throw Error('名称不能为空'); if (dirty) throw Error('请先保存或放弃当前修改'); await renameConfig(view.name, ruleName.trim()); setRuleDialog(null); setRulesOpen(false); } })}>{ruleDialog === 'new' ? '创建' : '重命名'}</button></div></ControlledDialog>}
  </div>;
}

function blankFileRule(): FileRule {
  return { id: crypto.randomUUID(), type: '', patterns: ['*.log'], timestampRegex: '', timestampLayout: '', localName: '{alias}-{type}-{name}' };
}

function FileRuleDrawer({ rules, onClose, onSave }: { rules: FileRule[]; onClose: () => void; onSave: (rules: FileRule[]) => void }) {
  const root = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [selected, setSelected] = useState(rules[0]?.id || '');
  const [creating, setCreating] = useState(rules.length === 0);
  const [draft, setDraft] = useState<FileRule>(() => rules[0] ? { ...rules[0], patterns: [...rules[0].patterns] } : blankFileRule());
  const [error, setError] = useState('');
  useEffect(() => {
    root.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const pick = (rule: FileRule) => {
    setSelected(rule.id);
    setCreating(false);
    setDraft({ ...rule, patterns: [...rule.patterns] });
    setError('');
  };
  const save = () => {
    const saved = upsertFileRule(rules, draft);
    if (saved.error || !saved.rule) {
      setError(saved.error || '没有保存');
      return;
    }
    onSave(saved.rules);
    setSelected(saved.rule.id);
    setDraft({ ...saved.rule, patterns: [...saved.rule.patterns] });
    setCreating(false);
    setError('');
  };
  const remove = () => {
    const next = rules.filter(rule => rule.id !== selected);
    onSave(next);
    const fallback = next[0];
    if (fallback) pick(fallback);
    else {
      setCreating(true);
      setSelected('');
      setDraft(blankFileRule());
      setError('');
    }
  };
  const builtin = isBuiltinLogType(draft.type.trim());
  const restore = missingBuiltinRules(rules);
  return createPortal(<>
    <div className="drawer-scrim" onClick={onClose} />
    <aside ref={root} className="drawer" role="dialog" aria-modal="true" aria-label="公共文件规则" tabIndex={-1}>
      <header className="drawer-hd"><div><h3>公共文件规则</h3></div><button type="button" className="btn sm ghost" aria-label="关闭" onClick={onClose}><IconClose size={16} /></button></header>
      <div className="drawer-bd">
        <p className="hint">只保存在这台电脑。编辑或删除不会改节点上已保存的采集规则。</p>
        <div className="chip-row">{rules.map(rule => <button type="button" key={rule.id} className={`chip ${!creating && rule.id === selected ? 'on' : ''}`} aria-pressed={!creating && rule.id === selected} onClick={() => pick(rule)}>{rule.type}</button>)}{!rules.length && <span className="hint">还没有公共规则。</span>}</div>
        <div className="inline-flex">
          <button type="button" className="btn sm" onClick={() => { setCreating(true); setSelected(''); setDraft(blankFileRule()); setError(''); }}>新建</button>
          {!!restore.length && <button type="button" className="btn sm" onClick={() => { onSave([...rules, ...restore]); pick(restore[0]); }}>补回内置规则</button>}
        </div>
        <label className="field"><span>类型名称</span><input aria-label="公共规则类型名称" value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value })} /></label>
        <label className="field"><span>文件匹配规则</span><textarea className="pat" aria-label="公共文件匹配规则" value={draft.patterns.join('\n')} onChange={event => setDraft({ ...draft, patterns: event.target.value.split('\n') })} /><span className="tip field-note">每行一条，不要写目录。</span></label>
        <label className="field"><span>时间戳布局</span><input aria-label="公共规则时间戳布局" value={draft.timestampLayout} placeholder="2006-01-02 15:04:05" onChange={event => setDraft({ ...draft, timestampLayout: event.target.value })} /></label>
        <label className="field"><span>时间戳正则</span><textarea className="re" aria-label="公共规则时间戳正则" value={draft.timestampRegex} placeholder="(?P<ts>…)" onChange={event => setDraft({ ...draft, timestampRegex: event.target.value })} /></label>
        {builtin ? <label className="field"><span>本地命名模板</span><input value="内置类型固定命名" disabled /></label> : <label className="field"><span>本地命名模板</span><input aria-label="公共规则本地命名模板" value={draft.localName} placeholder="{alias}-{type}-{name}" onChange={event => setDraft({ ...draft, localName: event.target.value })} /></label>}
        {error && <p className="hint" role="alert">{error}</p>}
        <button type="button" className="btn primary" onClick={save}>保存公共规则</button>
        <button type="button" className="btn danger" disabled={creating || !rules.length} onClick={remove}>删除此公共规则</button>
      </div>
      <footer className="drawer-ft"><button type="button" className="btn" onClick={onClose}>关闭</button></footer>
    </aside>
  </>, document.querySelector('.app.atlas') ?? document.body);
}
