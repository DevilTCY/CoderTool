import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { call, type Device } from '../bridge';
import { IconArrowUp, IconClose, IconInfo, IconPlay, IconPlus, IconTrash, IconWarning } from '../icons';
import {
  DHCP_APPLY, DHCP_CLIENT_SHOW, DHCP_OPT_PH, DH_TPL, DH_V4_STATES, dhMsgs, dhcpClients, dhcpPacket, dhcpPlan, dhcpPlanIssue, dhcpServer, isPH, macInt, macNotes, newDhcpDraft, newStep,
  optKindChoices, optMessage, spaced, tplSteps, withProtocol,
  type DhcpClients, type DhcpDest, type DhcpOpt, type DhcpOptKind, type DhcpOptRow, type DhcpOverride, type DhcpSessionDraft, type DhcpVal
} from '../features/dhcp-draft';
import {
  DHCP_STATUS_LABEL, idleRun, isActive, mergeStatus, resultKey, runCounts, runRows, startedRun,
  type DhcpIface, type DhcpResult, type DhcpRunState, type DhcpStatusData
} from '../features/dhcp-run';

export type DhcpUi = { pick: number; stepAt: number; editing: string };
type Update = (fn: (d: DhcpSessionDraft) => DhcpSessionDraft) => void;
type Scope = 'all' | 'ov';

// 页面切换不清空草稿和执行结果；只在本次运行的内存里，不写盘。
let session: { draft: DhcpSessionDraft; ui: DhcpUi; run: DhcpRunState } | null = null;

const Hint = ({ children }: { children: ReactNode }) => <p className="hint">{children}</p>;
const Note = ({ kind, children }: { kind: string; children: ReactNode }) => <div className={`note ${kind}`}>{children}</div>;
const Val = ({ v }: { v: DhcpVal }) => isPH(v) ? <span className="ph" title="运行时取自上一步响应；草稿不会产生这个值">‹{v.ph}›</span> : <>{v}</>;
const newOpt = (): DhcpOptRow => ({ id: crypto.randomUUID(), code: '', kind: 'text', value: '' });

function Field({ label, value, onChange, ph = '', mono, type, tip, area }: { label: string; value: string; onChange: (v: string) => void; ph?: string; mono?: boolean; type?: string; tip?: string; area?: boolean }) {
  return <label className="field"><span>{label}</span>
    {area
      ? <textarea value={value} placeholder={ph} onChange={e => onChange(e.target.value)} />
      : <input value={value} placeholder={ph} type={type} className={mono ? 'mono' : undefined} onChange={e => onChange(e.target.value)} />}
    {tip && <span className="tip">{tip}</span>}
  </label>;
}
function Select({ label, value, items, onChange, tip }: { label: string; value: string; items: [string, string][]; onChange: (v: string) => void; tip?: string }) {
  return <label className="field"><span>{label}</span><select value={value} onChange={e => onChange(e.target.value)}>{items.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{tip && <span className="tip">{tip}</span>}</label>;
}
function Seg<T extends string>({ label, items, cur, onPick }: { label: string; items: [T, string][]; cur: T; onPick: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{items.map(([v, l]) => <button key={v} type="button" className={cur === v ? 'on' : ''} aria-pressed={cur === v} onClick={() => onPick(v)}>{l}</button>)}</div>;
}
function IfaceSelect({ d, ifaces, error, onPick, onRefresh }: { d: DhcpSessionDraft; ifaces?: DhcpIface[] | null; error?: string; onPick: (v: string) => void; onRefresh?: () => void }) {
  const v6 = d.protocol === 'ipv6';
  const linkLocal = (i: DhcpIface) => i.v6.find(a => /^fe80:/i.test(a)) || '';
  const usable = (ifaces || []).filter(i => v6 ? !!linkLocal(i) : i.v4.length > 0);
  const items: [string, string][] = [['', v6 ? '请选择网卡' : '系统默认（按路由表）'], ...usable.map(i => [i.name, `${i.name} · ${v6 ? linkLocal(i) : i.v4.join(', ')}${i.up ? '' : ' · 未启用'}`] as [string, string])];
  if (d.iface && !usable.some(i => i.name === d.iface)) items.push([d.iface, `${d.iface} · 本机没有`]);
  const cur = usable.find(i => i.name === d.iface);
  const tip = ifaces === undefined ? '发送时用本机网卡；在 DHCP 报文模拟页选择。' : error || (ifaces === null ? '正在读取本机网卡…' : cur ? `MAC ${cur.mac || '—'}` : v6 ? 'DHCPv6 用这块网卡的链路本地地址发组播。' : '广播从默认路由的网卡发出。');
  return <div className="field"><span>发送接口</span>
    <div className="row" style={{ flexWrap: 'nowrap' }}><select aria-label="发送接口" value={d.iface} onChange={e => onPick(e.target.value)}>{items.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>{onRefresh && <button type="button" className="btn sm" onClick={onRefresh}>刷新</button>}</div>
    <span className="tip">{tip}</span></div>;
}
const Sec = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <section className="dh-sec"><h3><span className="n">{n}</span>{title}</h3>{children}</section>;

function OptEditor({ protocol, scope, rows, onEdit, onRemove }: { protocol: DhcpSessionDraft['protocol']; scope: Scope; rows: DhcpOptRow[]; onEdit: (id: string, patch: Partial<DhcpOptRow>) => void; onRemove: (id: string) => void }) {
  if (!rows.length) return <Hint>{scope === 'all' ? '还没有整批选项。' : '这个客户端还没有单独选项。'}</Hint>;
  return <table className="tbl opt-tbl"><thead><tr><th>代码</th><th>类型</th><th>值</th><th /></tr></thead><tbody>{rows.map(r => {
    const msg = optMessage(protocol, r, scope);
    return <tr key={r.id}>
      <td><input className="cell-edit mono" aria-label="选项代码" value={r.code} onChange={e => onEdit(r.id, { code: e.target.value })} /></td>
      <td><select className="picker" aria-label="值类型" value={r.kind} onChange={e => onEdit(r.id, { kind: e.target.value as DhcpOptKind, ...(e.target.value === 'empty' ? { value: '' } : {}) })}>{optKindChoices(protocol, r).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td><input className="cell-edit mono" aria-label="选项值" value={r.value} disabled={r.kind === 'empty'} placeholder={DHCP_OPT_PH[r.kind]} onChange={e => onEdit(r.id, { value: e.target.value })} /><span className={`opt-msg ${msg.cls}`}>{msg.text}</span></td>
      <td><button type="button" className="btn xs ghost" aria-label="删除这条选项" onClick={() => onRemove(r.id)}><IconTrash size={15} /></button></td>
    </tr>;
  })}</tbody></table>;
}

/* ---------- 左栏：会话草稿编辑器（配置页 .dhcp 草稿共用） ---------- */
export function DhcpDraftEditor({ draft: d, update, devices, stepAt = -1, onUi = () => undefined, ifaces, ifaceError, onRefreshIfaces }: { draft: DhcpSessionDraft; update: Update; devices: Pick<Device, 'id' | 'host'>[]; stepAt?: number; onUi?: (patch: Partial<DhcpUi>) => void; ifaces?: DhcpIface[] | null; ifaceError?: string; onRefreshIfaces?: () => void }) {
  const v6 = d.protocol === 'ipv6', M = dhMsgs(d.protocol), srv = dhcpServer(d, devices);
  const set = <K extends keyof DhcpSessionDraft>(k: K, v: DhcpSessionDraft[K]) => update(x => ({ ...x, [k]: v }));
  const setAddr = (k: 'network' | 'poolStart' | 'poolEnd' | 'exact', v: string) => update(x => v6 ? { ...x, v6: { ...x.v6, [k]: v } } : { ...x, v4: { ...x.v4, [k]: v } });
  const setR4 = (k: keyof DhcpSessionDraft['relay4'], v: string) => update(x => ({ ...x, relay4: { ...x.relay4, [k]: v } }));
  const setR6 = (i: number, patch: Partial<DhcpSessionDraft['relay6'][number]>) => update(x => ({ ...x, relay6: x.relay6.map((l, j) => j === i ? { ...l, ...patch } : l) }));
  const src = v6 ? d.v6 : d.v4;
  const relay = d.topo !== 'direct';

  const setProtocol = (p: DhcpSessionDraft['protocol']) => { if (p === d.protocol) return; update(x => withProtocol(x, p)); onUi({ stepAt: 0, pick: 0, editing: '' }); };
  const setRapid = (on: boolean) => update(x => ({ ...x, rapid: on, steps: x.steps.map(st => st.msg === 'SOLICIT' && ['ADVERTISE', 'REPLY（Rapid）'].includes(st.expect) ? { ...st, expect: on ? 'REPLY（Rapid）' : 'ADVERTISE' } : st) }));
  const applyTpl = (id: string) => { update(x => { const rapid = x.protocol === 'ipv6' ? id === 'rapid' : x.rapid; return { ...x, template: id, rapid, steps: tplSteps(x.protocol, id, rapid) }; }); onUi({ stepAt: 0 }); };
  const stepSet = (id: string, field: 'msg' | 'state' | 'expect', val: string) => update(x => ({ ...x, template: '', steps: x.steps.map(st => st.id !== id ? st : field === 'msg' ? { ...newStep(x.protocol, val, undefined, x.rapid), id } : { ...st, [field]: val }) }));
  const stepAdd = () => { const last = d.steps[d.steps.length - 1]; const msg = v6 ? (last ? 'RENEW' : 'SOLICIT') : (last ? 'RELEASE' : 'DISCOVER'); update(x => ({ ...x, template: '', steps: [...x.steps, newStep(x.protocol, msg, undefined, x.rapid)] })); onUi({ stepAt: d.steps.length }); };
  const stepDel = (id: string) => { update(x => ({ ...x, template: '', steps: x.steps.filter(st => st.id !== id) })); onUi({ stepAt: Math.min(stepAt, Math.max(0, d.steps.length - 2)) }); };
  const stepMove = (id: string, dir: number) => {
    const i = d.steps.findIndex(x => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= d.steps.length) return;
    update(x => { const a = [...x.steps]; [a[i], a[j]] = [a[j], a[i]]; return { ...x, template: '', steps: a }; });
    onUi({ stepAt: j });
  };
  const editOpt = (id: string, patch: Partial<DhcpOptRow>) => update(x => ({ ...x, sharedOptions: x.sharedOptions.map(r => r.id === id ? { ...r, ...patch } : r) }));

  const topo: [DhcpSessionDraft['topo'], string][] = v6 ? [['direct', '直连'], ['relay', '中继']] : [['direct', '直连'], ['relay3', '三层中继'], ['relay2', '二层中继（82）']];
  const count = <Field label="请求数量" value={d.requestCount} ph="4" type="number" onChange={v => set('requestCount', v)} />;
  const applyFields = d.apply === 'pool'
    ? <div className="form c3"><Field label="起始地址" value={src.poolStart} ph={v6 ? '2001:db8:10::100' : '192.0.2.10'} mono onChange={v => setAddr('poolStart', v)} /><Field label="结束地址" value={src.poolEnd} ph={v6 ? '2001:db8:10::1ff' : '192.0.2.40'} mono onChange={v => setAddr('poolEnd', v)} />{count}</div>
    : d.apply === 'exact'
      ? <Field label="地址" value={src.exact} ph={`每行一个 ${v6 ? 'IPv6' : 'IPv4'}`} area tip="每行一个，也可用空格或逗号分隔。重复地址只保留一次。" onChange={v => setAddr('exact', v)} />
      : <div className="form"><Field label="网段" value={src.network} ph={v6 ? '2001:db8:10::/64' : '192.0.2.0/24'} mono tip={v6 ? '从网段第一个主机地址起取。' : '不含网络地址和广播地址；/31 与 /32 按全部地址。'} onChange={v => setAddr('network', v)} />{count}</div>;
  const ident = v6
    ? <>
      <div className="form c4">
        <Field label="起始 MAC" value={d.macStart} ph="00:11:22:00:00:01" mono onChange={v => set('macStart', v)} />
        <Select label="DUID" value={d.duidMode} items={[['ll', 'DUID-LL · 00030001+MAC'], ['llt', 'DUID-LLT · 固定时间+MAC']]} onChange={v => set('duidMode', v as DhcpSessionDraft['duidMode'])} />
        <Select label="IA" value={d.ia} items={[['na', 'IA_NA · 地址'], ['pd', 'IA_PD · 前缀'], ['na+pd', 'IA_NA + IA_PD'], ['ta', 'IA_TA · 临时地址']]} onChange={v => set('ia', v as DhcpSessionDraft['ia'])} />
        <Field label="IAID" value={d.iaid} ph="1" type="number" onChange={v => set('iaid', v)} />
      </div>
      <div className="row">{(d.ia === 'pd' || d.ia === 'na+pd') && <div style={{ width: 180 }}><Field label="前缀长度提示" value={d.pdLen} ph="56" type="number" onChange={v => set('pdLen', v)} /></div>}<label className="dh-check"><input type="checkbox" checked={d.rapid} onChange={e => setRapid(e.target.checked)} />SOLICIT 带 Rapid Commit（14）</label></div>
    </>
    : <div className="form c3">
      <Field label="起始 MAC" value={d.macStart} ph="00:11:22:00:00:01" mono onChange={v => set('macStart', v)} />
      <Select label="Client-ID（61）" value={d.cidMode} items={[['mac', '01 + MAC'], ['none', '不带 61']]} onChange={v => set('cidMode', v as DhcpSessionDraft['cidMode'])} />
      <div className="field"><span>flags</span><label className="dh-check" style={{ minHeight: 34 }}><input type="checkbox" checked={d.broadcast} onChange={e => set('broadcast', e.target.checked)} />广播位（0x8000）</label></div>
    </div>;

  const steps = d.steps.map((st, i) => {
    const meta = M[st.msg];
    return <li key={st.id} className={i === stepAt ? 'on' : ''}>
      <button type="button" className="n" title="在右侧预览这一步" onClick={() => onUi({ stepAt: i })}>{i + 1}</button>
      <select className="picker" aria-label={`第 ${i + 1} 步报文`} value={st.msg} onChange={e => stepSet(st.id, 'msg', e.target.value)}>{Object.keys(M).map(m => <option key={m}>{m}</option>)}</select>
      {!v6 && st.msg === 'REQUEST'
        ? <select className="picker" aria-label={`第 ${i + 1} 步客户端状态`} value={st.state} onChange={e => stepSet(st.id, 'state', e.target.value)}>{DH_V4_STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        : <span className="muted tiny">{meta.mutate ? '会修改服务端租约' : '—'}</span>}
      <span className="dh-exp"><span className="muted">期望</span>{meta.expect.length > 1
        ? <select className="picker" aria-label={`第 ${i + 1} 步期望响应`} value={st.expect} onChange={e => stepSet(st.id, 'expect', e.target.value)}>{meta.expect.map(x => <option key={x}>{x}</option>)}</select>
        : <span className="tag">{meta.expect[0]}</span>}</span>
      <span className="dh-acts">
        <button type="button" className="btn xs ghost" aria-label="上移" disabled={!i} onClick={() => stepMove(st.id, -1)}><IconArrowUp size={15} /></button>
        <button type="button" className="btn xs ghost" aria-label="删除这一步" onClick={() => stepDel(st.id)}><IconTrash size={15} /></button>
      </span>
    </li>;
  });

  let relaySec: ReactNode = null;
  if (relay && !v6) {
    const l3 = d.topo === 'relay3', r = d.relay4;
    relaySec = <Sec n={4} title={l3 ? '三层中继' : '二层中继'}>
      <div className="form c3">
        {l3 ? <Field label="giaddr" value={r.giaddr} ph="198.51.100.1" mono tip="服务端回包发到这里。" onChange={v => setR4('giaddr', v)} />
          : <label className="field"><span>giaddr</span><input value="0.0.0.0" disabled /><span className="tip">二层中继不改 giaddr。</span></label>}
        {l3 && <Field label="中继源地址" value={r.src} ph="同 giaddr" mono onChange={v => setR4('src', v)} />}
        <Field label="Subnet Selection（118）" value={r.opt118} ph="可选" mono onChange={v => setR4('opt118', v)} />
      </div>
      <div className="dh-sub">Option 82 子选项</div>
      <div className="form c3">
        <Field label="1 · Circuit-ID" value={r.circuit} ph="eth0/1" onChange={v => setR4('circuit', v)} />
        <Field label="2 · Remote-ID" value={r.remote} ph="sw-01" onChange={v => setR4('remote', v)} />
        <Field label="5 · Link Selection" value={r.linkSel} ph="可选，IPv4" mono onChange={v => setR4('linkSel', v)} />
      </div>
    </Sec>;
  } else if (relay) {
    const L = d.relay6;
    relaySec = <Sec n={4} title="中继层">
      {L.map((l, i) => <div key={i} className="dh-layer">
        <div className="row between"><b className="tiny">第 {i + 1} 层{i === 0 ? ' · 最外层，UDP 源地址' : ''}{i === L.length - 1 ? ' · 紧邻客户端' : ''}</b>{L.length > 1 && <button type="button" className="btn xs ghost" aria-label="删除这一层" onClick={() => update(x => ({ ...x, relay6: x.relay6.filter((_, j) => j !== i) }))}><IconTrash size={15} /></button>}</div>
        <div className="form c3">
          <Field label="中继地址" value={l.src} ph="2001:db8:ffff::2" mono onChange={v => setR6(i, { src: v })} />
          <Field label="link-address" value={l.link} ph="2001:db8:10::1" mono onChange={v => setR6(i, { link: v })} />
          <Field label="Interface-ID（18）" value={l.ifaceId} ph="可选" onChange={v => setR6(i, { ifaceId: v })} />
        </div>
        <label className="dh-check"><input type="checkbox" checked={l.o79} onChange={e => setR6(i, { o79: e.target.checked })} />带 79 客户端链路层地址（让服务端拿到 MAC）</label>
      </div>)}
      <div className="row"><button type="button" className="btn sm" onClick={() => update(x => ({ ...x, relay6: [{ src: '', link: '', ifaceId: '', o79: false }, ...x.relay6] }))}><IconPlus size={15} />在外侧加一层</button><span className="hint">peer-address 自动取内一层中继或客户端链路本地地址；hop-count 由外向内递减。</span></div>
    </Sec>;
  }

  return <div className="stack">
    <Sec n={1} title="去向">
      <div className="row"><Seg label="协议" items={[['ipv4', 'IPv4'], ['ipv6', 'IPv6']]} cur={d.protocol} onPick={setProtocol} /><Seg label="拓扑" items={topo} cur={d.topo} onPick={v => set('topo', v)} /></div>
      <div className="form c3">
        <Select label="目标设备" value={d.device} items={[['', '不使用设备'], ...devices.map(x => [x.id, `${x.id} · ${x.host}`] as [string, string]), ...(d.device && !devices.some(x => x.id === d.device) ? [[d.device, `${d.device} · 已删除`] as [string, string]] : [])]} tip={v6 ? '设备登记的是 IPv4 SSH 地址，IPv6 服务端地址请另填。' : ''} onChange={v => set('device', v)} />
        <Field label="服务端地址" value={d.server} ph={v6 ? '2001:db8:ffff::10' : (srv.fromDevice ? srv.addr : '192.0.2.21')} mono tip={v6 ? (d.topo === 'relay' ? '中继模式必填。' : '直连发组播 ff02::1:2，不需要。') : (srv.fromDevice ? '留空用设备地址。' : '')} onChange={v => set('server', v)} />
        <Field label="服务端端口" value={d.port} ph={v6 ? '547' : '67'} type="number" onChange={v => set('port', v)} />
      </div>
      <div className="form">
        <IfaceSelect d={d} ifaces={ifaces} error={ifaceError} onPick={v => set('iface', v)} onRefresh={onRefreshIfaces} />
        {v6
          ? <Field label="SERVERID（DUID hex）" value={d.serverDuid} ph="000100012b6a5c00001122334455" mono tip="前面没有 ADVERTISE/REPLY 步骤时用于 SERVERID。" onChange={v => set('serverDuid', v)} />
          : <Field label="Server-ID（54）" value={d.serverId} ph="192.0.2.21" mono tip="前面没有 OFFER/ACK 步骤时用于 54。" onChange={v => set('serverId', v)} />}
      </div>
      {relay
        ? <Note kind="warn">中继模式目前只能预览报文；要真实发送，请切换到直连。</Note>
        : <div className="row"><Seg<DhcpDest> label="发往" items={v6 ? [['broadcast', '组播 ff02::1:2'], ['unicast', '单播到服务端']] : [['broadcast', '广播 255.255.255.255'], ['unicast', '单播到服务端']]} cur={d.dest} onPick={v => set('dest', v)} /><span className="hint">{d.dest === 'unicast' ? '广播类报文也直接发给服务端地址，可以跨网段送达；响应能否回到本机取决于服务端。' : (v6 ? '组播只在本链路有效。' : '广播只在本机二层网段内有效。') + 'RENEW、RELEASE、INFORM 始终单播。'}</span></div>}
    </Sec>
    <Sec n={2} title="客户端">
      <Seg label="申请方式" items={DHCP_APPLY} cur={d.apply} onPick={v => { set('apply', v); onUi({ pick: 0 }); }} />
      {applyFields}
      <Hint>{v6 ? '每个地址对应一个客户端，作为 IA 里的地址提示；最终地址以服务端 ADVERTISE/REPLY 为准。' : '每个地址对应一个客户端。DISCOVER、INIT-REBOOT 放进 50，RENEW、RELEASE、INFORM 放进 ciaddr；最终地址以服务端响应为准。'}</Hint>
      {ident}
      <Hint>MAC 从起始值逐个加 1，可在右侧客户端表单独修改。首字节不要带本地管理位（例如 02），否则会被服务端丢弃。</Hint>
    </Sec>
    <Sec n={3} title="步骤">
      <div className="row">
        <select className="picker" aria-label="从模板开始" value={d.template} onChange={e => { if (e.target.value) applyTpl(e.target.value); }}><option value="">{d.template ? '' : '自定义步骤 · '}从模板开始…</option>{DH_TPL[d.protocol].map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
        <span className="grow" />
        <button type="button" className="btn sm" onClick={stepAdd}><IconPlus size={15} />添加步骤</button>
      </div>
      {d.steps.length ? <ol className="dh-steps">{steps}</ol> : <Hint>还没有步骤。</Hint>}
      <Hint>同一个客户端按顺序执行。后一步需要的 yiaddr、Server-ID、IA 资源取自前一步的期望响应，在预览里以 ‹占位› 显示。</Hint>
    </Sec>
    {relaySec}
    <Sec n={relay ? 5 : 4} title="Options">
      <Hint>{v6 ? '整批 Options 放进每个客户端的内层报文。ORO（6）列出要请求的代码；RELEASE、DECLINE 不带。' : '整批 Options 放进 DISCOVER、REQUEST、INFORM；RELEASE、DECLINE 只带身份与地址。'}</Hint>
      <OptEditor protocol={d.protocol} scope="all" rows={d.sharedOptions} onEdit={editOpt} onRemove={id => update(x => ({ ...x, sharedOptions: x.sharedOptions.filter(r => r.id !== id) }))} />
      <div className="btn-row"><button type="button" className="btn sm" onClick={() => update(x => ({ ...x, sharedOptions: [...x.sharedOptions, newOpt()] }))}><IconPlus size={15} />添加选项</button></div>
      <Hint>单个客户端的选项在右侧客户端表点「单独设置」，同代码时代替整批。</Hint>
    </Sec>
    <Sec n={relay ? 6 : 5} title="执行">
      <div className="form c3">
        <Field label="超时（毫秒）" value={d.timeoutMs} ph="3000" type="number" tip="每次发送后等待响应的时间。" onChange={v => set('timeoutMs', v)} />
        <Field label="重试次数" value={d.retries} ph="2" type="number" tip="期望「无响应」的步骤只发一次。" onChange={v => set('retries', v)} />
        <Field label="并发客户端" value={d.concurrency} ph="8" type="number" tip="同一客户端的步骤始终按顺序执行。" onChange={v => set('concurrency', v)} />
      </div>
      <label className="dh-check"><input type="checkbox" checked={d.capture} disabled={!d.device && !d.capture} onChange={e => set('capture', e.target.checked)} />在目标设备上抓包观察服务端（SSH 执行 tcpdump，需要 root）</label>
      <Hint>{d.device ? '本机收不到响应时（服务端在别的网段、响应发往广播或租约地址、被防火墙拦截），抓到的响应同样用于判定和回填后续步骤，还能区分「请求没送到」和「服务端没回」。' : '先在「去向」选择目标设备，才能在服务端抓包。'}</Hint>
    </Sec>
  </div>;
}

/* ---------- 右栏 ---------- */
function OptRows({ list, depth = 0 }: { list: DhcpOpt[]; depth?: number }) {
  return <>{list.map((o, i) => <OptRow key={`${o.code}-${i}`} o={o} depth={depth} />)}</>;
}
function OptRow({ o, depth }: { o: DhcpOpt; depth: number }) {
  const hex = o.code === 255 ? 'ff' : o.hex == null ? <span className="muted">含占位，运行时确定</span> : spaced(o.hex).slice(0, 96) + (o.hex.length > 64 ? ' …' : '');
  return <>
    <tr className={depth ? 'sub' : ''}><td className="mono">{o.code}</td><td>{depth ? <span className="muted">└ </span> : null}{o.name}</td><td className="mono"><Val v={o.val} /></td><td className="mono dh-hex">{hex}</td></tr>
    {o.sub && <OptRows list={o.sub} depth={depth + 1} />}
  </>;
}
const OptTable = ({ list }: { list: DhcpOpt[] }) => <table className="tbl dh-opt"><thead><tr><th>代码</th><th>名称</th><th>值</th><th>字节</th></tr></thead><tbody><OptRows list={list} /></tbody></table>;

function Preview({ d, ui, clients, devices, onUi }: { d: DhcpSessionDraft; ui: DhcpUi; clients: DhcpClients; devices: Device[]; onUi: (p: Partial<DhcpUi>) => void }) {
  if (clients.error) return <Note kind="danger">{clients.error}</Note>;
  if (!d.steps.length) return <Hint>还没有步骤。在左侧选一个模板，或添加步骤。</Hint>;
  const k = Math.min(ui.stepAt, d.steps.length - 1);
  const shown = clients.rows.slice(0, DHCP_CLIENT_SHOW);
  const pick = Math.min(ui.pick, shown.length - 1);
  const c = shown[pick], st = d.steps[k];
  const p = dhcpPacket(d, devices, c, k);
  return <div className="stack">
    <div className="dh-pv-hd">
      <select className="picker" aria-label="预览哪个客户端" value={pick} onChange={e => onUi({ pick: Number(e.target.value) || 0 })}>{shown.map((r, i) => <option key={r.ip} value={i}>{`#${i + 1} · ${r.ip}`}</option>)}</select>
      <div className="seg" role="tablist" aria-label="预览步骤">{d.steps.map((x, i) => <button key={x.id} type="button" role="tab" className={i === k ? 'on' : ''} aria-selected={i === k} onClick={() => onUi({ stepAt: i })}>{i + 1} · {x.msg}{x.state && x.msg === 'REQUEST' ? ' · ' + x.state.toUpperCase() : ''}</button>)}</div>
    </div>
    <div className="dh-route"><b className="mono">{p.route.src}</b><span className="muted">→</span><b className="mono">{p.route.dst}</b><span className="grow" /><span className="muted tiny">{p.route.proto} 负载约 {p.route.size} 字节 · 期望 {st.expect}</span></div>
    {p.notes.length > 0 && <ul className="dh-warn">{p.notes.map(([kind, t], i) => <li key={i} className={kind}>{kind === 'info' ? <IconInfo size={14} /> : <IconWarning size={14} />}<span>{t}</span></li>)}</ul>}
    {p.layers.length > 0 && <>
      <div className="dh-sub">中继封装（外 → 内）</div>
      {p.layers.map(l => <div key={l.n} className="dh-layer-pv"><div className="row"><b>第 {l.n} 层 · RELAY-FORW</b><span className="muted tiny mono">hop {l.hop} · link {l.link} · peer {l.peer}</span></div><OptTable list={l.opts} /></div>)}
      <div className="dh-sub">内层报文</div>
    </>}
    <table className="tbl dh-kv"><tbody>{p.head.map(([a, b]) => <tr key={a}><td>{a}</td><td className="mono"><Val v={b} /></td></tr>)}</tbody></table>
    <OptTable list={p.opts} />
  </div>;
}

function ClientTable({ d, ui, clients, onPick, onEdit }: { d: DhcpSessionDraft; ui: DhcpUi; clients: DhcpClients; onPick: (i: number) => void; onEdit: (ip: string) => void }) {
  if (clients.error) return null;
  const v6 = d.protocol === 'ipv6';
  const shown = clients.rows.slice(0, DHCP_CLIENT_SHOW);
  const pick = Math.min(ui.pick, shown.length - 1);
  const more = clients.total > shown.length ? `共 ${clients.total} 个客户端，这里列出前 ${shown.length} 个；其余按同一规则生成。` : `共 ${clients.total} 个客户端。`;
  return <>
    <table className="tbl dh-ct"><thead><tr><th>地址</th><th>MAC</th><th /></tr></thead><tbody>{shown.map((r, i) => {
      const optN = r.opts.filter(o => String(o.code ?? '').trim()).length;
      const bits = [r.macOv ? 'MAC' : '', r.idOv ? (v6 ? 'DUID' : '61') : '', optN ? `${optN} 项选项` : ''].filter(Boolean).join(' · ');
      const bad = macNotes(r).some(n => n[0] === 'danger');
      return <tr key={r.ip} className={`click ${i === pick ? 'on' : ''}`} onClick={() => onPick(i)} title={(v6 ? 'DUID ' : 'Client-ID ') + (r.id || '不带')}>
        <td className="mono">{r.ip}</td><td className={`mono ${bad ? 'dh-bad' : ''}`}>{r.mac}</td>
        <td><div className="dh-ct-act">{bits && <span className="tag info">{bits}</span>}<button type="button" className="btn xs" onClick={e => { e.stopPropagation(); onEdit(r.ip); }}>{ui.editing === r.ip ? '收起' : '单独设置'}</button></div></td>
      </tr>;
    })}</tbody></table>
    <Hint>{`${more} 地址范围：${clients.span}`}</Hint>
  </>;
}

function OverrideEditor({ d, ui, clients, update, onEdit }: { d: DhcpSessionDraft; ui: DhcpUi; clients: DhcpClients; update: Update; onEdit: (ip: string) => void }) {
  const ip = ui.editing;
  if (!ip) return null;
  const row = clients.rows.find(r => r.ip === ip);
  if (!row) return <Note kind="warn">客户端 <b className="mono">{ip}</b> 已不在当前名单里，单独设置暂不生效。</Note>;
  const ov = d.overrides[ip] || {}, v6 = d.protocol === 'ipv6';
  const macBad = !!ov.mac && macInt(ov.mac) === null;
  const setOv = (patch: (o: DhcpOverride) => DhcpOverride) => update(x => ({ ...x, overrides: { ...x.overrides, [ip]: patch(x.overrides[ip] || {}) } }));
  const rows = ov.options || [];
  return <div className="dh-ov">
    <div className="row between"><b>单独设置 · <span className="mono">{ip}</span></b><div className="btn-row">
      <button type="button" className="btn xs" onClick={() => update(x => { const o = { ...x.overrides }; delete o[ip]; return { ...x, overrides: o }; })}>清除单独设置</button>
      <button type="button" className="btn xs ghost" onClick={() => onEdit(ip)}>收起</button>
    </div></div>
    <div className="form">
      <label className="field"><span>MAC</span><input className="mono" value={ov.mac || ''} placeholder={row.macOv ? '' : row.mac} onChange={e => setOv(o => ({ ...o, mac: e.target.value }))} /><span className="tip">{macBad ? '格式不对，暂用规则计算的 MAC。' : '留空按起始 MAC 递增。'}</span></label>
      <label className="field"><span>{v6 ? 'DUID（hex）' : 'Client-ID（hex）'}</span><input className="mono" value={(v6 ? ov.duid : ov.cid) || ''} placeholder="按规则生成" onChange={e => setOv(o => ({ ...o, [v6 ? 'duid' : 'cid']: e.target.value }))} /><span className="tip">留空按规则生成。</span></label>
    </div>
    <div className="dh-sub">这个客户端的 Options（同代码时代替整批）</div>
    <OptEditor protocol={d.protocol} scope="ov" rows={rows}
      onEdit={(id, patch) => setOv(o => ({ ...o, options: (o.options || []).map(r => r.id === id ? { ...r, ...patch } : r) }))}
      onRemove={id => setOv(o => ({ ...o, options: (o.options || []).filter(r => r.id !== id) }))} />
    <div className="btn-row"><button type="button" className="btn sm" onClick={() => setOv(o => ({ ...o, options: [...(o.options || []), newOpt()] }))}><IconPlus size={15} />添加选项</button></div>
  </div>;
}

const RUN_ROWS_MAX = 400;
const PHASE_LABEL: Record<DhcpRunState['phase'], [string, string]> = { idle: ['未执行', ''], starting: ['正在启动', 'info'], running: ['执行中', 'info'], succeeded: ['已完成', 'ok'], failed: ['失败', 'danger'], cancelled: ['已停止', 'warn'] };
const secs = (ms: number) => ms < 1000 ? `${ms} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`;

function ReplyDetail({ r }: { r: DhcpResult }) {
  const opts = r.reply?.opts || [];
  return <div className="dh-ov">
    <div className="row between"><b>#{r.client + 1} <span className="mono">{r.ip}</span> · 第 {r.step + 1} 步 {r.msg}</b><span className="muted tiny mono">{r.at}</span></div>
    <p className="hint">{r.detail}</p>
    <table className="tbl dh-kv"><tbody>
      {r.dest && <tr><td>发往</td><td className="mono">{r.dest}</td></tr>}
      {r.xid && <tr><td>事务号</td><td className="mono">{r.xid}</td></tr>}
      {r.attempts > 0 && <tr><td>发送次数</td><td>{r.attempts}</td></tr>}
      {r.reply && <tr><td>响应</td><td className="mono">{r.reply.kind}{r.reply.status ? ' · ' + r.reply.status : ''} · 来自 {r.reply.from} · {r.reply.via === 'capture' ? '设备抓包' : '本机'}</td></tr>}
    </tbody></table>
    {opts.length > 0 && <table className="tbl dh-opt"><thead><tr><th>代码</th><th>名称</th><th>值</th><th>字节</th></tr></thead><tbody>{opts.map((o, i) => <tr key={i}><td className="mono">{o.code}</td><td>{o.name || '自定义'}</td><td className="mono">{o.text || '—'}</td><td className="mono dh-hex">{spaced(o.hex).slice(0, 96)}{o.hex.length > 64 ? ' …' : ''}</td></tr>)}</tbody></table>}
  </div>;
}

function RunView({ run, issue }: { run: DhcpRunState; issue: string }) {
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [picked, setPicked] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight; }, [run.logs.length]);
  if (run.phase === 'idle') return <div className="stack">
    {issue ? <Note kind="warn">{issue}</Note> : <Hint>按左侧草稿真实发送报文，逐步关联响应并对照期望。点右上角「发送」开始。</Hint>}
    <Hint>运行时才有的值（yiaddr、Server-ID、IA 资源）取自同一客户端前一步的真实响应；前一步没拿到时，后续步骤会标记为跳过，不会用假值发送。</Hint>
  </div>;
  const c = runCounts(run), [label, cls] = PHASE_LABEL[run.phase];
  const rows = runRows(run, onlyIssues);
  const sel = picked ? run.results[picked] : undefined;
  const hints = [...run.warnings, ...(run.summary?.hints || [])];
  const chips: [keyof typeof DHCP_STATUS_LABEL, number][] = [['pass', c.pass], ['fail', c.fail], ['timeout', c.timeout], ['skipped', c.skipped], ['error', c.error], ['cancelled', c.cancelled], ['running', c.running], ['pending', c.pending]];
  return <div className="stack">
    <div className="dh-route"><span className={`tag ${cls}`}>{label}</span><b>{c.done} / {c.total} 步</b><span className="grow" /><span className="muted tiny">{run.protocol === 'ipv6' ? 'DHCPv6' : 'DHCPv4'} · {run.clients.length} 个客户端 · {secs(run.elapsed)}</span></div>
    {run.message && <Note kind={run.phase === 'failed' ? 'danger' : run.phase === 'cancelled' ? 'warn' : 'info'}>{run.message}</Note>}
    <div className="row">{chips.filter(([, n]) => n > 0).map(([k, n]) => <span key={k} className={`tag ${DHCP_STATUS_LABEL[k][1]}`}>{DHCP_STATUS_LABEL[k][0]} {n}</span>)}</div>
    {hints.length > 0 && <ul className="dh-warn">{hints.map((t, i) => <li key={i} className="warn"><IconWarning size={14} /><span>{t}</span></li>)}</ul>}
    {c.total > 0 && <>
      <div className="row between"><div className="kicker" style={{ margin: 0 }}>逐步结果</div><label className="dh-check"><input type="checkbox" checked={onlyIssues} onChange={e => setOnlyIssues(e.target.checked)} />只看异常</label></div>
      {rows.length ? <div className="dh-run-tbl"><table className="tbl dh-ct dh-run"><thead><tr><th>客户端</th><th>步骤</th><th>期望</th><th>结果</th><th>实际</th><th>耗时</th></tr></thead><tbody>{rows.slice(0, RUN_ROWS_MAX).map(r => {
        const k = resultKey(r.client, r.step), st = r.result?.status || 'pending', [l, lc] = DHCP_STATUS_LABEL[st];
        return <tr key={k} className={`click ${picked === k ? 'on' : ''}`} onClick={() => setPicked(picked === k ? '' : k)} title={r.result?.detail || ''}>
          <td className="mono">#{r.client + 1} {r.ip}</td><td>{r.step + 1} · {r.msg}</td><td className="muted">{r.expect}</td>
          <td><span className={`tag ${lc}`}>{l}</span>{r.result?.reply?.via === 'capture' && <span className="tag info" title="本机没收到，结果来自设备抓包">抓包</span>}</td>
          <td className="mono">{r.result?.actual || '—'}</td><td className="muted tiny">{r.result?.reply ? `${r.result.rttMs} ms` : ''}{r.result && r.result.attempts > 1 ? ` · ${r.result.attempts} 次` : ''}</td>
        </tr>;
      })}</tbody></table></div> : <Hint>{onlyIssues ? '没有异常的步骤。' : '还没有结果。'}</Hint>}
      {rows.length > RUN_ROWS_MAX && <Hint>{`只列出前 ${RUN_ROWS_MAX} 行，共 ${rows.length} 行；勾选「只看异常」缩小范围。`}</Hint>}
      {sel && <ReplyDetail r={sel} />}
    </>}
    <details className="fold" open={run.phase === 'failed'}><summary>执行日志（{run.logs.length}）</summary><div className="in"><div ref={logRef} className="dh-log">{run.logs.length ? run.logs.map(l => <div key={l.seq} className={l.level}><span className="muted">{l.at}</span> {l.text}</div>) : <span className="muted">暂无日志。</span>}</div></div></details>
  </div>;
}

export function DhcpWorkbench({ devices }: { devices: Device[] }) {
  const [d, setD] = useState<DhcpSessionDraft>(() => session?.draft || newDhcpDraft(devices[0]?.id || ''));
  const [ui, setUi] = useState<DhcpUi>(() => session?.ui || { pick: 0, stepAt: 0, editing: '' });
  const [run, setRun] = useState<DhcpRunState>(() => session?.run || idleRun());
  const [tab, setTab] = useState<'preview' | 'run'>(() => session?.run.phase && session.run.phase !== 'idle' ? 'run' : 'preview');
  const [ifaces, setIfaces] = useState<DhcpIface[] | null>(null);
  const [ifaceError, setIfaceError] = useState('');
  useEffect(() => { session = { draft: d, ui, run }; }, [d, ui, run]);
  const [deviceSeeded, setDeviceSeeded] = useState(() => !!session || devices.length > 0);
  useEffect(() => {
    if (!devices.length) return;
    if (!deviceSeeded) { setDeviceSeeded(true); if (!d.device) setD(v => ({ ...v, device: devices[0].id })); return; }
    if (d.device && !devices.some(x => x.id === d.device)) setD(v => ({ ...v, device: '', capture: false }));
  }, [devices, d.device, deviceSeeded]);
  const loadIfaces = () => {
    setIfaceError('');
    call<{ interfaces: DhcpIface[] }>('dhcp.interfaces').then(r => setIfaces(r.interfaces || []), e => { setIfaces([]); setIfaceError(e instanceof Error ? e.message : String(e)); });
  };
  useEffect(loadIfaces, []);
  const onUi = (patch: Partial<DhcpUi>) => setUi(v => ({ ...v, ...patch }));
  const clients = useMemo(() => dhcpClients(d), [d]);
  const issue = dhcpPlanIssue(d, clients);
  const active = isActive(run.phase);
  const seq = useRef(0);
  seq.current = run.seq;
  useEffect(() => {
    if (run.phase !== 'running' || !run.taskId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const data = await call<DhcpStatusData>('dhcp.status', { taskId: run.taskId, since: seq.current });
        if (!stopped) setRun(s => mergeStatus(s, data));
      } catch (e) {
        if (!stopped) setRun(s => ({ ...s, phase: 'failed', message: `读取执行状态失败：${e instanceof Error ? e.message : String(e)}` }));
      } finally {
        if (!stopped) timer = setTimeout(tick, 400);
      }
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [run.phase, run.taskId]);
  const start = async () => {
    setTab('run');
    let plan;
    try { plan = dhcpPlan(d, devices, clients); } catch (e) { setRun({ ...idleRun(), phase: 'failed', message: e instanceof Error ? e.message : String(e) }); return; }
    setRun({ ...idleRun(), phase: 'starting' });
    try {
      const res = await call<{ taskId: string; warnings: string[] | null }>('dhcp.start', plan);
      setRun(startedRun(plan, res.taskId, res.warnings || []));
    } catch (e) {
      setRun({ ...idleRun(), phase: 'failed', message: e instanceof Error ? e.message : String(e) });
    }
  };
  const stop = () => { if (run.taskId) void call('dhcp.cancel', { taskId: run.taskId }).catch(() => undefined); };
  const edit = (ip: string) => {
    const i = clients.rows.findIndex(r => r.ip === ip);
    setUi(v => ({ ...v, editing: v.editing === ip ? '' : ip, ...(i >= 0 && i < DHCP_CLIENT_SHOW ? { pick: i } : {}) }));
  };
  const done = runCounts(run);
  const plannedSteps = clients.error ? 0 : clients.total * d.steps.length;

  return <div className="v10-page dhcp-v10">
    <div className="grid g2-wide fill dh-grid">
      <section className="panel">
        <header className="panel-hd"><div><h2>会话草稿</h2><div className="sub">修改只留在本页</div></div></header>
        <div className="panel-bd"><DhcpDraftEditor draft={d} update={setD} devices={devices} stepAt={ui.stepAt} onUi={onUi} ifaces={ifaces} ifaceError={ifaceError} onRefreshIfaces={loadIfaces} /></div>
      </section>
      <section className="panel">
        <header className="panel-hd">
          <div className="seg" role="tablist" aria-label="右侧视图">
            <button type="button" role="tab" className={tab === 'preview' ? 'on' : ''} aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>报文预览</button>
            <button type="button" role="tab" className={tab === 'run' ? 'on' : ''} aria-selected={tab === 'run'} onClick={() => setTab('run')}>执行结果{run.phase !== 'idle' && done.total ? ` · ${done.done}/${done.total}` : ''}</button>
          </div>
          {active
            ? <button type="button" className="btn sm" onClick={stop} disabled={run.phase === 'starting'}><IconClose size={15} />停止</button>
            : <button type="button" className="btn sm primary" onClick={() => void start()} disabled={!!issue} title={issue || `发送 ${clients.total} 个客户端 × ${d.steps.length} 步`}><IconPlay size={15} />发送{plannedSteps ? ` ${plannedSteps} 步` : ''}</button>}
        </header>
        <div className="panel-bd">
          <div id="dhcp-run" hidden={tab !== 'run'}><RunView run={run} issue={issue} /></div>
          <div className="stack" hidden={tab !== 'preview'}>
            <div id="dhcp-pv"><Preview d={d} ui={ui} clients={clients} devices={devices} onUi={onUi} /></div>
            <div><div className="kicker">客户端</div><div id="dhcp-ct"><ClientTable d={d} ui={ui} clients={clients} onPick={i => onUi({ pick: i })} onEdit={edit} /></div></div>
            <div id="dhcp-ov"><OverrideEditor d={d} ui={ui} clients={clients} update={setD} onEdit={edit} /></div>
          </div>
        </div>
      </section>
    </div>
  </div>;
}
