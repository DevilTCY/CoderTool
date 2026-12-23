// DHCP 会话草稿：按 local_docs 的 v4/v6 客户端模拟规范生成客户端与报文预览。
// 发送由 Go 后端 dhcp.start 完成；这里构造字段，运行时才有的值以占位交给后端回填。
export type DhcpProtocol = 'ipv4' | 'ipv6';
export type DhcpTopo = 'direct' | 'relay3' | 'relay2' | 'relay';
export type DhcpApply = 'network' | 'pool' | 'exact';
export type DhcpOptKind = 'text' | 'ipv4' | 'ipv6' | 'seconds' | 'hex' | 'codes' | 'empty';
export type DhcpOptRow = { id: string; code: string; kind: DhcpOptKind; value: string };
export type DhcpStep = { id: string; msg: string; state: string; expect: string };
export type DhcpAddrSet = { network: string; poolStart: string; poolEnd: string; exact: string };
export type DhcpRelay4 = { giaddr: string; src: string; circuit: string; remote: string; linkSel: string; opt118: string };
export type DhcpRelay6Layer = { src: string; link: string; ifaceId: string; o79: boolean };
export type DhcpOverride = { mac?: string; cid?: string; duid?: string; options?: DhcpOptRow[] };
export type DhcpDest = 'broadcast' | 'unicast';
export type DhcpSessionDraft = {
  protocol: DhcpProtocol; topo: DhcpTopo; device: string; server: string; port: string; serverId: string; serverDuid: string;
  iface: string; dest: DhcpDest; timeoutMs: string; retries: string; concurrency: string; capture: boolean;
  apply: DhcpApply; requestCount: string; v4: DhcpAddrSet; v6: DhcpAddrSet;
  macStart: string; cidMode: 'mac' | 'none'; broadcast: boolean; duidMode: 'll' | 'llt'; ia: 'na' | 'pd' | 'na+pd' | 'ta'; iaid: string; pdLen: string; rapid: boolean;
  relay4: DhcpRelay4; relay6: DhcpRelay6Layer[];
  template: string; steps: DhcpStep[]; sharedOptions: DhcpOptRow[]; overrides: Record<string, DhcpOverride>;
};
export type DhcpClient = { i: number; ip: string; mac: string; macOv: boolean; id: string; idOv: boolean; opts: DhcpOptRow[] };
export type DhcpClients = { error?: string; rows: DhcpClient[]; total: number; span: string };
export type DhcpPh = { ph: string };
export type DhcpVal = string | DhcpPh;
export type DhcpOpt = { code: number; name: string; val: DhcpVal; hex: string | null; len: number; sub?: DhcpOpt[]; head?: string };
export type DhcpNote = ['info' | 'warn' | 'danger', string];
export type DhcpLayer = { n: number; hop: number; link: string; peer: string; opts: DhcpOpt[] };
export type DhcpWire = { xid: string; flags?: number; ciaddr?: DhcpVal; giaddr?: string; hops?: number; chaddr?: string; msgType?: number; unicast: boolean };
export type DhcpPacket = { route: { src: string; dst: string; proto: string; size: number }; head: [string, DhcpVal][]; opts: DhcpOpt[]; notes: DhcpNote[]; layers: DhcpLayer[]; wire: DhcpWire };
type HostDevice = { id: string; host: string };

export const DHCP_APPLY: [DhcpApply, string][] = [['network', '网络'], ['pool', '地址池'], ['exact', '指定 IP']];
export const DHCP_CLIENT_MAX = 512;
export const DHCP_CLIENT_SHOW = 8;
type MsgMeta = { code: number; expect: string[]; mutate?: boolean };
export const DH_V4_MSG: Record<string, MsgMeta> = {
  DISCOVER: { code: 1, expect: ['OFFER', 'NAK', '无响应'] },
  REQUEST: { code: 3, expect: ['ACK', 'NAK', '无响应'] },
  DECLINE: { code: 4, expect: ['无响应'], mutate: true },
  RELEASE: { code: 7, expect: ['无响应'], mutate: true },
  INFORM: { code: 8, expect: ['ACK（无租期）', '无响应'] }
};
export const DH_V4_STATES: [string, string][] = [['selecting', 'SELECTING · 选定 OFFER'], ['init-reboot', 'INIT-REBOOT · 确认缓存地址'], ['renew', 'RENEW · 续租（单播）'], ['rebind', 'REBIND · 重绑定（广播）']];
export const DH_V6_MSG: Record<string, MsgMeta> = {
  SOLICIT: { code: 1, expect: ['ADVERTISE', 'REPLY（Rapid）', '无响应'] },
  REQUEST: { code: 3, expect: ['REPLY', '无响应'] },
  CONFIRM: { code: 4, expect: ['REPLY · Success', 'REPLY · NotOnLink', '无响应'] },
  RENEW: { code: 5, expect: ['REPLY', 'REPLY · NoBinding', '无响应'] },
  REBIND: { code: 6, expect: ['REPLY', '无响应'] },
  RELEASE: { code: 8, expect: ['REPLY'], mutate: true },
  DECLINE: { code: 9, expect: ['REPLY'], mutate: true },
  'INFORMATION-REQUEST': { code: 11, expect: ['REPLY', '无响应'] }
};
export const DH_TPL: Record<DhcpProtocol, [string, string, [string, string?][]][]> = {
  ipv4: [
    ['dora', 'DORA · 申请地址', [['DISCOVER'], ['REQUEST', 'selecting']]],
    ['dora-release', 'DORA 后释放', [['DISCOVER'], ['REQUEST', 'selecting'], ['RELEASE']]],
    ['init-reboot', 'INIT-REBOOT · 确认缓存地址', [['REQUEST', 'init-reboot']]],
    ['renew', 'RENEW · 续租', [['REQUEST', 'renew']]],
    ['rebind', 'REBIND · 重绑定', [['REQUEST', 'rebind']]],
    ['release', 'RELEASE · 释放', [['RELEASE']]],
    ['decline', 'DECLINE · 地址冲突', [['DECLINE']]],
    ['inform', 'INFORM · 只取配置', [['INFORM']]]
  ],
  ipv6: [
    ['sarr', '四包 · SOLICIT → REQUEST', [['SOLICIT'], ['REQUEST']]],
    ['sarr-release', '四包后释放', [['SOLICIT'], ['REQUEST'], ['RELEASE']]],
    ['rapid', 'Rapid Commit · 两包', [['SOLICIT']]],
    ['renew', 'RENEW · 续租', [['RENEW']]],
    ['rebind', 'REBIND · 重绑定', [['REBIND']]],
    ['confirm', 'CONFIRM · 链路确认', [['CONFIRM']]],
    ['release', 'RELEASE · 释放', [['RELEASE']]],
    ['decline', 'DECLINE · 地址冲突', [['DECLINE']]],
    ['info', 'INFORMATION-REQUEST · 只取配置', [['INFORMATION-REQUEST']]]
  ]
};
const DH_V4_NAME: Record<number, string> = { 1: '子网掩码', 3: '路由器', 6: 'DNS', 12: '主机名', 15: '域名', 50: '请求地址', 51: '租期', 53: '消息类型', 54: 'Server-ID', 55: '请求参数列表', 57: '最大报文长度', 60: 'Vendor Class', 61: 'Client-ID', 81: 'FQDN', 82: '中继代理信息', 118: 'Subnet Selection', 119: '域搜索' };
const DH_V6_NAME: Record<number, string> = { 1: 'CLIENTID', 2: 'SERVERID', 3: 'IA_NA', 4: 'IA_TA', 5: 'IAADDR', 6: 'ORO', 8: 'ELAPSED_TIME', 9: 'RELAY_MSG', 14: 'RAPID_COMMIT', 16: 'VENDOR_CLASS', 18: 'INTERFACE_ID', 23: 'DNS', 24: 'DOMAIN_SEARCH', 25: 'IA_PD', 26: 'IAPREFIX', 39: 'FQDN', 79: 'CLIENT_LINKLAYER' };
export const DHCP_OPT_KINDS: [DhcpOptKind, string][] = [['text', '文本'], ['ipv4', 'IPv4'], ['ipv6', 'IPv6'], ['seconds', '秒数'], ['hex', '十六进制'], ['codes', '代码列表'], ['empty', '空值']];
export const DHCP_OPT_PH: Record<DhcpOptKind, string> = { text: 'demo-host', ipv4: '192.0.2.10', ipv6: '2001:db8::10', seconds: '3600', hex: '0c0d', codes: '1 3 6 15', empty: '' };

const newId = () => crypto.randomUUID();
export const dhMsgs = (protocol: DhcpProtocol) => protocol === 'ipv6' ? DH_V6_MSG : DH_V4_MSG;

/* ---------- 草稿与步骤 ---------- */
export function newStep(protocol: DhcpProtocol, msg: string, state?: string, rapid = false): DhcpStep {
  const meta = dhMsgs(protocol)[msg];
  const st: DhcpStep = { id: newId(), msg, state: state || (msg === 'REQUEST' && protocol === 'ipv4' ? 'selecting' : ''), expect: meta.expect[0] };
  if (protocol === 'ipv6' && msg === 'SOLICIT' && rapid) st.expect = 'REPLY（Rapid）';
  return st;
}
export function tplSteps(protocol: DhcpProtocol, id: string, rapid = false): DhcpStep[] {
  const t = DH_TPL[protocol].find(x => x[0] === id);
  return t ? t[2].map(([m, st]) => newStep(protocol, m, st, rapid)) : [];
}
export function withProtocol(d: DhcpSessionDraft, protocol: DhcpProtocol): DhcpSessionDraft {
  const v6 = protocol === 'ipv6';
  const template = v6 ? 'sarr' : 'dora';
  return {
    ...d, protocol, topo: 'direct', rapid: false, template, steps: tplSteps(protocol, template),
    sharedOptions: v6 ? [{ id: newId(), code: '6', kind: 'codes', value: '23 24' }] : [{ id: newId(), code: '55', kind: 'codes', value: '1 3 6 15' }]
  };
}
export function newDhcpDraft(device = '', protocol: DhcpProtocol = 'ipv4'): DhcpSessionDraft {
  return withProtocol({
    protocol, topo: 'direct', device, server: '', port: '', serverId: '', serverDuid: '',
    iface: '', dest: 'broadcast', timeoutMs: '3000', retries: '2', concurrency: '8', capture: false,
    apply: 'network', requestCount: '4',
    v4: { network: '192.0.2.0/28', poolStart: '192.0.2.10', poolEnd: '192.0.2.40', exact: '192.0.2.100\n192.0.2.108' },
    v6: { network: '2001:db8:10::/64', poolStart: '2001:db8:10::100', poolEnd: '2001:db8:10::1ff', exact: '2001:db8:10::100\n2001:db8:10::108' },
    macStart: '00:11:22:00:00:01', cidMode: 'mac', broadcast: true, duidMode: 'll', ia: 'na', iaid: '1', pdLen: '56', rapid: false,
    relay4: { giaddr: '198.51.100.1', src: '', circuit: 'eth0/1', remote: '', linkSel: '', opt118: '' },
    relay6: [{ src: '2001:db8:ffff::2', link: '2001:db8:10::1', ifaceId: 'eth0/1', o79: true }],
    template: '', steps: [], sharedOptions: [], overrides: {}
  }, protocol);
}

/* ---------- 地址与 MAC ---------- */
export function parseV4(text: string): number[] | null {
  const m = String(text ?? '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.some(n => n > 255) ? null : o;
}
export function isV6(text: string): boolean {
  const v = String(text ?? '').trim();
  if (!v.includes(':') || !/^[0-9a-fA-F:]+$/.test(v)) return false;
  if ((v.match(/::/g) || []).length > 1) return false;
  if (v.startsWith(':') && !v.startsWith('::')) return false;
  if (v.endsWith(':') && !v.endsWith('::')) return false;
  const groups = v.split('::').join(':').split(':').filter(Boolean);
  if (groups.some(g => g.length > 4)) return false;
  return v.includes('::') ? groups.length < 8 : groups.length === 8;
}
function v6Big(text: string): bigint | null {
  const v = String(text ?? '').trim();
  if (!isV6(v)) return null;
  const [h, t] = v.split('::');
  const hp = h ? h.split(':') : [], tp = t ? t.split(':') : [];
  const fill = v.includes('::') ? 8 - hp.length - tp.length : 0;
  const g = [...hp, ...Array(fill).fill('0'), ...tp];
  if (g.length !== 8) return null;
  return g.reduce((a: bigint, x: string) => (a << 16n) + BigInt(parseInt(x || '0', 16)), 0n);
}
function bigV6(n: bigint): string {
  const g: string[] = [];
  for (let i = 0; i < 8; i++) { g.unshift((n & 0xffffn).toString(16)); n >>= 16n; }
  let best = -1, len = 0;
  for (let i = 0; i < 8;) { if (g[i] === '0') { let j = i; while (j < 8 && g[j] === '0') j++; if (j - i > len && j - i > 1) { best = i; len = j - i; } i = j; } else i++; }
  if (best < 0) return g.join(':');
  return g.slice(0, best).join(':') + '::' + g.slice(best + len).join(':');
}
const v4Int = (o: number[]) => ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
const intV4 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
export function macInt(t: string | undefined): bigint | null {
  const m = String(t || '').trim().toLowerCase().replace(/-/g, ':');
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(m)) return null;
  return BigInt('0x' + m.replaceAll(':', ''));
}
const intMac = (n: bigint) => n.toString(16).padStart(12, '0').match(/../g)!.join(':');
const macHex = (mac: string) => mac.replaceAll(':', '');

function want(d: DhcpSessionDraft): { n?: number; error?: string } {
  const raw = String(d.requestCount ?? '').trim();
  if (!/^[1-9]\d*$/.test(raw)) return { error: '请求数量要填大于 0 的整数。' };
  const n = Number(raw);
  if (n > DHCP_CLIENT_MAX) return { error: `请求数量最多 ${DHCP_CLIENT_MAX}。` };
  return { n };
}
export function dhcpAddrs(d: DhcpSessionDraft): { error?: string; addrs: string[]; span: string } {
  const v6 = d.protocol === 'ipv6', src = v6 ? d.v6 : d.v4;
  const fail = (error: string, span = '—') => ({ error, addrs: [], span });
  const fam = v6 ? 'IPv6' : 'IPv4';
  const parse = v6 ? (t: string) => v6Big(t) : (t: string) => { const o = parseV4(t); return o ? BigInt(v4Int(o)) : null; };
  const show = v6 ? bigV6 : (n: bigint) => intV4(Number(n));
  const take = (start: bigint, available: bigint, label: string) => {
    const w = want(d);
    if (w.error) return fail(w.error, label);
    if (BigInt(w.n!) > available) return fail(`这里只有 ${available.toLocaleString('zh-CN')} 个可用地址，请求数量不能超过它。`, label);
    const addrs: string[] = [];
    for (let i = 0; i < w.n!; i++) addrs.push(show(start + BigInt(i)));
    return { addrs, span: `${label} · ${w.n === 1 ? addrs[0] : addrs[0] + ' – ' + addrs[w.n! - 1]}` };
  };
  if (d.apply === 'exact') {
    const parts = String(src.exact || '').split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return fail(`请填写至少一个 ${fam} 地址。`);
    const addrs: string[] = [], bad: string[] = [], seen = new Set<string>();
    for (const p of parts) { const n = parse(p); if (n === null) { bad.push(p); continue; } const ip = show(n); if (seen.has(ip)) continue; seen.add(ip); addrs.push(ip); }
    if (bad.length) return fail(`这些不是有效的 ${fam} 地址：${bad.slice(0, 3).join('、')}${bad.length > 3 ? ' 等' : ''}。`);
    if (addrs.length > DHCP_CLIENT_MAX) return fail(`指定了 ${addrs.length} 个地址，本页最多展开 ${DHCP_CLIENT_MAX} 个。`);
    return { addrs, span: addrs.length === 1 ? addrs[0] : `${addrs.length} 个指定地址` };
  }
  if (d.apply === 'pool') {
    const a = parse(src.poolStart), b = parse(src.poolEnd);
    if (a === null || b === null) return fail(`地址池需要有效的 ${fam} 起始和结束地址。`);
    if (b < a) return fail('结束地址要在起始地址之后，或与它相同。');
    return take(a, b - a + 1n, `${show(a)} – ${show(b)}`);
  }
  const m = String(src.network || '').trim().match(/^(.+)\/(\d{1,3})$/);
  if (!m) return fail(v6 ? '网段写成 2001:db8:10::/64 这样的形式。' : '网段写成 192.0.2.0/24 这样的形式。');
  const base = parse(m[1]), prefix = Number(m[2]), bits = v6 ? 128 : 32;
  if (base === null) return fail('网段里的地址无效。');
  if (prefix > bits) return fail(`前缀长度应为 0–${bits}。`);
  const host = BigInt(bits - prefix), size = 1n << host;
  const net = (base >> host) << host;
  const label = `${show(net)}/${prefix}`;
  if (v6) return take(prefix === bits ? net : net + 1n, prefix === bits ? 1n : size - 1n, label);
  if (prefix >= 31) return take(net, size, label);
  return take(net + 1n, size - 2n, label);
}
export function dhcpClients(d: DhcpSessionDraft): DhcpClients {
  const v6 = d.protocol === 'ipv6';
  const a = dhcpAddrs(d);
  if (a.error) return { error: a.error, rows: [], total: 0, span: a.span };
  const base = macInt(d.macStart);
  if (base === null) return { error: '起始 MAC 要写成 00:11:22:00:00:01 这样的 6 个字节。', rows: [], total: 0, span: a.span };
  const rows = a.addrs.map((ip, i) => {
    const ov = d.overrides[ip] || {};
    const ovMac = macInt(ov.mac);
    const mac = intMac(ovMac !== null ? ovMac : (base + BigInt(i)) & 0xffffffffffffn);
    const auto = v6
      ? (d.duidMode === 'llt' ? '000100012b6a5c00' : '00030001') + macHex(mac)
      : (d.cidMode === 'none' ? '' : '01' + macHex(mac));
    const own = String(v6 ? ov.duid || '' : ov.cid || '').replace(/[:\s]/g, '').toLowerCase();
    return { i, ip, mac, macOv: ovMac !== null, id: own || auto, idOv: !!own, opts: ov.options || [] };
  });
  return { rows, total: rows.length, span: a.span };
}

/* ---------- 编码 ---------- */
const hb = (n: number) => n.toString(16).padStart(2, '0');
function hu(n: number, bytes: number) { let h = ''; for (let i = bytes - 1; i >= 0; i--) h += hb(Math.floor(n / 2 ** (8 * i)) % 256); return h; }
const utf8 = (t: string) => Array.from(new TextEncoder().encode(t), hb).join('');
const v4Hex = (ip: string) => { const o = parseV4(ip); return o ? o.map(hb).join('') : ''; };
const v6Hex = (ip: string) => { const n = v6Big(ip); return n === null ? '' : n.toString(16).padStart(32, '0'); };
export const spaced = (h: string) => h.match(/../g)?.join(' ') || '';
const PH = (name: string): DhcpPh => ({ ph: name });
export const isPH = (v: unknown): v is DhcpPh => !!v && typeof v === 'object' && 'ph' in v;
const O = (code: number, name: string, val: DhcpVal, hex: string | null, len?: number, sub?: DhcpOpt[]): DhcpOpt => ({ code, name, val, hex, len: len ?? (hex == null ? 0 : hex.length / 2), sub });

export function optIssue(protocol: DhcpProtocol, row: DhcpOptRow): string {
  const v6 = protocol === 'ipv6';
  const code = String(row.code ?? '').trim(), value = String(row.value ?? '').trim();
  if (!code && !value && row.kind !== 'empty') return '';
  const max = v6 ? 65535 : 254;
  const codeErr = v6 ? '代码要是 1–65535 的整数' : '代码要是 1–254 的整数';
  if (!/^\d+$/.test(code)) return codeErr;
  const n = Number(code);
  if (n < 1 || n > max) return codeErr;
  if (!v6 && n === 53) return '53 由步骤里的报文决定，这里不重复填写';
  if (v6 && [1, 2, 3, 4, 25, 9].includes(n)) return `${DH_V6_NAME[n]} 由客户端身份和 IA 设置生成，这里不重复填写`;
  if (row.kind === 'ipv4' && v6) return 'IPv6 草稿不用 IPv4 值';
  if (row.kind === 'ipv6' && !v6) return 'IPv4 草稿不用 IPv6 值';
  if (row.kind === 'empty') return '';
  if (!value) return '填写值，或把类型改成空值';
  if (row.kind === 'ipv4' && !parseV4(value)) return '值要是 IPv4 地址';
  if (row.kind === 'ipv6' && !isV6(value)) return '值要是 IPv6 地址';
  if (row.kind === 'seconds' && (!/^\d+$/.test(value) || Number(value) > 4294967295)) return '秒数要是 0–4294967295 的整数';
  if (row.kind === 'hex') { const h = value.replace(/[:\s]/g, ''); if (!/^[0-9a-fA-F]+$/.test(h) || h.length % 2) return '十六进制按字节填写，例如 0c0d'; }
  if (row.kind === 'codes') { const p = value.split(/[\s,]+/).filter(Boolean); if (!p.length || p.some(x => !/^\d+$/.test(x) || Number(x) < 1 || Number(x) > max)) return '代码列表用空格或逗号分隔'; }
  return '';
}
function optWarn(protocol: DhcpProtocol, row: DhcpOptRow, scope: 'all' | 'ov'): string {
  if (optIssue(protocol, row) || scope !== 'all' || protocol === 'ipv6') return '';
  const n = Number(String(row.code ?? '').trim());
  if (n === 50) return '50 写在整批会让所有客户端请求同一个地址；步骤会按申请方式自动生成 50';
  if (n === 61) return '61 写在整批会让所有客户端共用同一个 Client-ID；请用 Client-ID 规则';
  if (n === 54) return '54 由步骤生成；单独发送时请在「去向」填 Server-ID';
  return '';
}
export function optMessage(protocol: DhcpProtocol, row: DhcpOptRow, scope: 'all' | 'ov'): { text: string; cls: '' | 'bad' | 'warn' } {
  const i = optIssue(protocol, row), w = i ? '' : optWarn(protocol, row, scope);
  return { text: i || w, cls: i ? 'bad' : w ? 'warn' : '' };
}
export function optKindChoices(protocol: DhcpProtocol, row?: DhcpOptRow): [DhcpOptKind, string][] {
  const v6 = protocol === 'ipv6';
  const k = DHCP_OPT_KINDS.filter(([x]) => v6 ? x !== 'ipv4' : x !== 'ipv6');
  if (row && !k.some(x => x[0] === row.kind)) { const e = DHCP_OPT_KINDS.find(x => x[0] === row.kind); if (e) k.push(e); }
  return k;
}
function optEnc(protocol: DhcpProtocol, row: DhcpOptRow): string {
  const v = String(row.value ?? '').trim();
  switch (row.kind) {
    case 'text': return utf8(v);
    case 'ipv4': return v4Hex(v);
    case 'ipv6': return v6Hex(v);
    case 'seconds': return hu(Number(v), 4);
    case 'hex': return v.replace(/[:\s]/g, '').toLowerCase();
    case 'codes': return v.split(/[\s,]+/).filter(Boolean).map(x => hu(Number(x), protocol === 'ipv6' ? 2 : 1)).join('');
    default: return '';
  }
}
function userOpts(d: DhcpSessionDraft, c: DhcpClient) {
  const merged = new Map<string, DhcpOptRow & { from: string }>();
  for (const r of d.sharedOptions) if (!optIssue(d.protocol, r) && String(r.code).trim()) merged.set(String(Number(r.code)), { ...r, from: '整批' });
  for (const r of c.opts) if (!optIssue(d.protocol, r) && String(r.code).trim()) merged.set(String(Number(r.code)), { ...r, from: '单独' });
  return [...merged.values()];
}
function userRow(protocol: DhcpProtocol, r: DhcpOptRow & { from: string }) {
  const n = Number(r.code), hex = optEnc(protocol, r);
  const name = (protocol === 'ipv6' ? DH_V6_NAME : DH_V4_NAME)[n] || '自定义';
  const val = r.kind === 'empty' ? '（空值）' : String(r.value).trim();
  return O(n, name + (r.from === '单独' ? ' · 单独' : ''), val, hex);
}

/* ---------- 步骤上下文 ---------- */
export function dhcpServer(d: DhcpSessionDraft, devices: HostDevice[]) {
  const dev = devices.find(x => x.id === d.device);
  const v6 = d.protocol === 'ipv6';
  const addr = String(d.server || '').trim() || (v6 ? '' : (dev?.host || ''));
  const port = String(d.port || '').trim() || (v6 ? '547' : '67');
  return { addr, port, fromDevice: !String(d.server || '').trim() && !!dev && !v6 };
}
function ctxOf(d: DhcpSessionDraft, k: number) {
  const c = { offer: false, ack: false, adv: false, bound: false };
  for (let j = 0; j < k; j++) {
    const x = d.steps[j];
    if (x.msg === 'DISCOVER' && x.expect === 'OFFER') c.offer = true;
    if (x.msg === 'REQUEST' && x.expect === 'ACK') c.ack = true;
    if (x.msg === 'SOLICIT' && x.expect === 'ADVERTISE') c.adv = true;
    if ((x.msg === 'SOLICIT' && x.expect === 'REPLY（Rapid）') || (['REQUEST', 'RENEW', 'REBIND'].includes(x.msg) && x.expect === 'REPLY')) c.bound = true;
  }
  return c;
}
function xidOf(d: DhcpSessionDraft, c: DhcpClient, k: number, bytes: number) {
  let grp = k;
  const st = d.steps;
  if (st[k]?.msg === 'REQUEST' && st[k].state === 'selecting' && k > 0 && st[k - 1].msg === 'DISCOVER') grp = k - 1;
  let h = 2166136261;
  for (const ch of c.mac + '#' + grp + '#' + d.protocol) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0').slice(0, bytes * 2);
}

/* ---------- IPv4 报文 ---------- */
function build4(d: DhcpSessionDraft, devices: HostDevice[], c: DhcpClient, k: number): DhcpPacket {
  const st = d.steps[k], ctx = ctxOf(d, k), srv = dhcpServer(d, devices), r = d.relay4;
  const notes: DhcpNote[] = [];
  const sidManual = String(d.serverId || '').trim();
  const sid: DhcpVal | null = ctx.ack ? PH('ACK.Server-ID') : ctx.offer ? PH('OFFER.Server-ID') : (parseV4(sidManual) ? sidManual : null);
  const bound: DhcpVal = ctx.ack ? PH('ACK.yiaddr') : c.ip;
  let ciaddr: DhcpVal = '0.0.0.0', o50: DhcpVal | null = null, o54: DhcpVal | null = null, unicast = false, bcast = !!d.broadcast;
  switch (st.msg) {
    case 'DISCOVER': o50 = c.ip; notes.push(['info', '50 只是提示。服务端按 find_lease / allocate_lease 决定地址，以 OFFER 的 yiaddr 为准；也可能回 NAK 或不响应。']); break;
    case 'REQUEST':
      if (st.state === 'selecting') {
        o50 = ctx.offer ? PH('OFFER.yiaddr') : c.ip; o54 = sid;
        if (!ctx.offer) notes.push([sid ? 'warn' : 'danger', `前面没有期望 OFFER 的 DISCOVER。50 暂用本客户端地址，54 ${sid ? '用「去向」里手填的 Server-ID' : '缺失，SELECTING 必须带 54'}。`]);
      } else if (st.state === 'init-reboot') { o50 = c.ip; notes.push(['info', 'INIT-REBOOT 带 50、不带 54，可以不先 DISCOVER。地址不属于当前链路时，authoritative 服务端回 NAK，否则不响应。']); }
      else { ciaddr = bound; unicast = st.state === 'renew'; bcast = false; notes.push(['info', `${st.state === 'renew' ? 'RENEW 从租约地址单播到服务端' : 'REBIND 广播，可经中继'}，不带 50/54。服务端没有单独的续租消息类型。`]); }
      break;
    case 'RELEASE': ciaddr = bound; o54 = sid; unicast = true; bcast = false; break;
    case 'DECLINE': o50 = ctx.ack ? PH('ACK.yiaddr') : c.ip; o54 = sid; break;
    case 'INFORM': ciaddr = bound; unicast = true; bcast = false; notes.push(['info', 'INFORM 不申请租约：响应 ACK 不含 51/58/59，yiaddr 也不是新地址。']); break;
  }
  if (DH_V4_MSG[st.msg].mutate) notes.push(['warn', `${st.msg} 会修改服务端的真实租约状态，服务端不回包，期望只能是「无响应」。自动绑定的租约可能不会被释放。`]);
  const relay3 = d.topo === 'relay3' && !unicast, relay2 = d.topo === 'relay2' && !unicast;
  if (unicast && d.topo !== 'direct') notes.push(['info', '单播报文从客户端直接发给服务端，不经过中继，giaddr 为 0。']);
  const giaddr = relay3 ? (String(r.giaddr || '').trim() || '0.0.0.0') : '0.0.0.0';
  if (relay3 && !parseV4(r.giaddr)) notes.push(['danger', '三层中继需要可路由的 giaddr。服务端回包发到 giaddr:67，本机要能在这个地址收包。']);
  const srvAddr = srv.addr || '‹服务端地址›';
  let src: string, dst: string;
  if (relay3) { src = `${String(r.src || '').trim() || giaddr}:67`; dst = `${srvAddr}:${srv.port}`; }
  else if (unicast) { src = `${isPH(ciaddr) ? '‹ACK.yiaddr›' : ciaddr}:68`; dst = `${srvAddr}:${srv.port}`; }
  else { src = '0.0.0.0:68'; dst = `255.255.255.255:${srv.port}`; }
  if ((relay3 || unicast) && !srv.addr) notes.push(['danger', '没有服务端地址。请在「去向」选择设备或填写服务端地址。']);

  const head: [string, DhcpVal][] = [
    ['op', '1 · BOOTREQUEST'], ['htype / hlen', '1 / 6'], ['hops', relay3 ? '1' : '0'],
    ['xid', '0x' + xidOf(d, c, k, 4)], ['secs', '0'], ['flags', bcast ? '0x8000 · 广播' : '0x0000'],
    ['ciaddr', ciaddr], ['yiaddr', '0.0.0.0'], ['siaddr', '0.0.0.0'], ['giaddr', giaddr],
    ['chaddr', c.mac], ['cookie', '63 82 53 63']
  ];
  const opts = [O(53, DH_V4_NAME[53], `${DH_V4_MSG[st.msg].code} · ${st.msg}`, hb(DH_V4_MSG[st.msg].code))];
  if (c.id) opts.push(O(61, DH_V4_NAME[61] + (c.idOv ? ' · 单独' : ''), c.id, c.id));
  const user = ['RELEASE', 'DECLINE'].includes(st.msg) ? [] : userOpts(d, c);
  const userCodes = new Set(user.map(u => Number(u.code)));
  if (o50 !== null && !userCodes.has(50)) opts.push(O(50, DH_V4_NAME[50], o50, isPH(o50) ? null : v4Hex(o50), 4));
  if (o54 !== null && !userCodes.has(54)) opts.push(O(54, DH_V4_NAME[54], o54, isPH(o54) ? null : v4Hex(o54), 4));
  for (const u of user) {
    if (Number(u.code) === 61 && c.id) { opts.splice(opts.findIndex(o => o.code === 61), 1); notes.push(['warn', '自定义 61 覆盖了 Client-ID 规则。']); }
    if (Number(u.code) === 50 && o50 !== null) notes.push(['warn', '自定义 50 覆盖了按步骤生成的请求地址。']);
    opts.push(userRow(d.protocol, u));
  }
  if (['RELEASE', 'DECLINE'].includes(st.msg) && d.sharedOptions.length) notes.push(['info', `${st.msg} 只带身份与地址，整批 Options 不放进这一包。`]);
  if (relay3 || relay2) {
    const sub: DhcpOpt[] = [];
    if (String(r.circuit || '').trim()) sub.push(O(1, 'Circuit-ID', r.circuit.trim(), utf8(r.circuit.trim())));
    if (String(r.remote || '').trim()) sub.push(O(2, 'Remote-ID', r.remote.trim(), utf8(r.remote.trim())));
    if (parseV4(r.linkSel)) sub.push(O(5, 'Link Selection', r.linkSel.trim(), v4Hex(r.linkSel)));
    if (sub.length) { const hex = sub.map(x => hb(x.code) + hb(x.len) + x.hex).join(''); opts.push(O(82, DH_V4_NAME[82], `${sub.length} 个子选项`, hex, hex.length / 2, sub)); }
    else if (relay2) notes.push(['warn', '二层中继（giaddr=0）至少填一个 Option 82 子选项，否则和直连没有区别。']);
    if (String(r.linkSel || '').trim() && !parseV4(r.linkSel)) notes.push(['danger', 'Link Selection 不是有效 IPv4。服务端选网失败时不会回退到 giaddr。']);
  }
  if ((relay3 || relay2) && parseV4(r.opt118)) opts.push(O(118, DH_V4_NAME[118], r.opt118.trim(), v4Hex(r.opt118)));
  if ((relay3 || relay2) && (String(r.linkSel || '').trim() || String(r.opt118 || '').trim())) notes.push(['info', '选网优先级：82 子选项 5 > 118 > giaddr。选网值无效时选网失败，不再回退。']);
  opts.push(O(255, 'END', '—', 'ff', 0));
  const size = 236 + 4 + opts.reduce((a, o) => a + (o.code === 255 ? 1 : 2 + o.len), 0);
  const xid = xidOf(d, c, k, 4);
  const wire: DhcpWire = { xid, flags: bcast ? 0x8000 : 0, ciaddr, giaddr, hops: relay3 ? 1 : 0, chaddr: c.mac, unicast };
  return { route: { src, dst, proto: 'UDP', size }, head, opts, notes, layers: [], wire };
}

/* ---------- IPv6 报文 ---------- */
function linkLocal(mac: string) {
  const b = mac.split(':').map(x => parseInt(x, 16)); b[0] ^= 2;
  const g = [(b[0] << 8) | b[1], (b[2] << 8) | 0xff, (0xfe << 8) | b[3], (b[4] << 8) | b[5]];
  return bigV6((0xfe80n << 112n) | g.reduce((a: bigint, x) => (a << 16n) + BigInt(x), 0n));
}
const opt6Hex = (o: DhcpOpt) => o.hex == null ? null : hu(o.code, 2) + hu(o.len, 2) + o.hex;
function ia(code: number, name: string, iaid: number, head: string, sub: DhcpOpt[]) {
  const subHex = sub.map(opt6Hex);
  const len = head.length / 2 + sub.reduce((a, x) => a + 4 + x.len, 0);
  const hex = subHex.every(x => x != null) ? head + subHex.join('') : null;
  return { ...O(code, name, `IAID ${iaid}`, hex, len, sub), head };
}
function build6(d: DhcpSessionDraft, devices: HostDevice[], c: DhcpClient, k: number): DhcpPacket {
  const st = d.steps[k], ctx = ctxOf(d, k), srv = dhcpServer(d, devices), notes: DhcpNote[] = [];
  const m = st.msg, meta = DH_V6_MSG[m];
  const opts = [O(1, DH_V6_NAME[1] + (c.idOv ? ' · 单独' : ''), c.id, c.id)];
  if (['REQUEST', 'RENEW', 'RELEASE', 'DECLINE'].includes(m)) {
    const man = String(d.serverDuid || '').replace(/[:\s]/g, '').toLowerCase();
    const v: DhcpVal | null = ctx.adv ? PH('ADVERTISE.SERVERID') : ctx.bound ? PH('REPLY.SERVERID') : (/^([0-9a-f]{2})+$/.test(man) ? man : null);
    if (v === null) notes.push(['danger', `${m} 必须带本机 SERVERID。前面没有 ADVERTISE/REPLY 步骤时，请在「去向」填写 SERVERID。`]);
    else opts.push(O(2, DH_V6_NAME[2], v, isPH(v) ? null : v, isPH(v) ? 14 : undefined));
  }
  const iaid = Math.max(0, Math.min(4294967295, Number(d.iaid) || 0));
  const iaHead = hu(iaid, 4) + '00000000' + '00000000';
  const hint: DhcpVal = m === 'SOLICIT' ? c.ip : m === 'REQUEST' ? (ctx.adv ? PH('ADVERTISE.IAADDR') : c.ip) : (ctx.bound ? PH('REPLY.IAADDR') : c.ip);
  const addrOpt = (a: DhcpVal) => O(5, DH_V6_NAME[5], isPH(a) ? a : `${a} · 0 / 0`, isPH(a) ? null : v6Hex(a) + '00000000' + '00000000', 24);
  const plen = Math.max(1, Math.min(128, Number(d.pdLen) || 56));
  const pfx: DhcpVal = m === 'SOLICIT' ? `::/${plen}` : (ctx.adv && m === 'REQUEST') ? PH('ADVERTISE.IAPREFIX') : ctx.bound ? PH('REPLY.IAPREFIX') : `::/${plen}`;
  const pfxOpt = O(26, DH_V6_NAME[26], isPH(pfx) ? pfx : `${pfx} · 0 / 0`, isPH(pfx) ? null : '00000000' + '00000000' + hb(plen) + '0'.repeat(32), 25);
  if (m === 'INFORMATION-REQUEST') notes.push(['info', 'INFORMATION-REQUEST 禁止携带 IA，已自动省略；只取配置，不分配资源。']);
  else {
    const wantNa = d.ia === 'na' || d.ia === 'na+pd', wantPd = d.ia === 'pd' || d.ia === 'na+pd', wantTa = d.ia === 'ta';
    if (wantNa) opts.push(ia(3, DH_V6_NAME[3], iaid, iaHead, [addrOpt(hint)]));
    if (wantTa) opts.push(ia(4, DH_V6_NAME[4], iaid, hu(iaid, 4), [addrOpt(hint)]));
    if (wantPd) {
      if (m === 'CONFIRM') notes.push(['info', 'CONFIRM 忽略 IA_PD，只检查 IA_NA/TA 地址是否在链路，不续租、不证明归属。']);
      else if (m === 'DECLINE') notes.push(['info', 'DECLINE 只处理 IA_NA，IA_PD 会被服务端删除，这里不放进报文。']);
      else opts.push(ia(25, DH_V6_NAME[25], iaid, iaHead, [pfxOpt]));
    }
    if (m === 'CONFIRM' && !wantNa && !wantTa) notes.push(['warn', 'CONFIRM 没有任何地址时服务端直接丢弃。']);
    if (m === 'SOLICIT') notes.push(['info', 'IA 里的地址/前缀只是提示。链路外的提示会被忽略，并撤销 Rapid Commit。']);
    if (['RENEW', 'REBIND'].includes(m)) notes.push(['info', 'REPLY 不等于续租成功：要逐个 IA 检查状态码与 lifetime（NoBinding、lifetime 为 0 都可能出现）。']);
  }
  if (!['RELEASE', 'DECLINE'].includes(m)) for (const u of userOpts(d, c)) opts.push(userRow(d.protocol, u));
  opts.push(O(8, DH_V6_NAME[8], '0', '0000'));
  if (m === 'SOLICIT' && d.rapid) { opts.push(O(14, DH_V6_NAME[14], '（空值）', '', 0)); notes.push(['info', 'Rapid Commit 需要服务端根配置也启用 14；只有客户端请求时仍回 ADVERTISE。']); }
  if (meta.mutate) notes.push(['warn', `${m} 会修改服务端的真实租约状态。顶层 Success 不代表每个资源都已释放，自动绑定的地址可能被保留。`]);
  const head: [string, DhcpVal][] = [['msg-type', `${meta.code} · ${m}`], ['transaction-id', '0x' + xidOf(d, c, k, 3)]];
  const innerLen = 4 + opts.reduce((a, o) => a + 4 + o.len, 0);
  const ll = linkLocal(c.mac);
  const layers: DhcpLayer[] = [];
  let route: DhcpPacket['route'];
  if (d.topo === 'relay') {
    const L = d.relay6;
    let carried = innerLen;
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i], peer = i === L.length - 1 ? ll : (String(L[i + 1].src || '').trim() || '‹内层中继地址›');
      const lo: DhcpOpt[] = [];
      if (String(l.ifaceId || '').trim()) lo.push(O(18, DH_V6_NAME[18], l.ifaceId.trim(), utf8(l.ifaceId.trim())));
      if (l.o79) lo.push(O(79, DH_V6_NAME[79], `1 · ${c.mac}`, '0001' + macHex(c.mac)));
      lo.push(O(9, DH_V6_NAME[9], i === L.length - 1 ? `内层 ${m}` : `第 ${i + 2} 层 RELAY-FORW`, null, carried));
      const link = String(l.link || '').trim() || '::';
      if (link === '::' || /^fe80:/i.test(link)) notes.push(['info', `第 ${i + 1} 层 link-address 为 :: 或链路本地，服务端按 L2 relay 处理，用接收接口选网。`]);
      else if (!isV6(link)) notes.push(['danger', `第 ${i + 1} 层 link-address 不是有效 IPv6。`]);
      layers.unshift({ n: i + 1, hop: L.length - 1 - i, link, peer, opts: lo });
      carried = 34 + lo.reduce((a, o) => a + 4 + o.len, 0);
    }
    const outer = String(L[0]?.src || '').trim() || '‹中继地址›';
    if (!srv.addr) notes.push(['danger', '中继模式需要服务端 IPv6 地址。']);
    route = { src: `${outer}:547`, dst: `${srv.addr || '‹服务端 IPv6›'}:${srv.port}`, proto: 'UDP', size: carried };
    notes.push(['info', '回包发到最外层中继的源地址，需要逐层解开 RELAY-REPL，核对 Interface-ID 后再按内层 transaction-id 关联。']);
    if (!L.some(l => l.o79)) notes.push(['info', '没有任何一层带 79：服务端拿不到报文 MAC（DUID 里的 MAC 不算），MAC 黑名单与按 MAC 自动绑定不适用。']);
  } else {
    route = { src: `[${ll}]:546`, dst: `[ff02::1:2]:${srv.port}`, proto: 'UDP', size: innerLen };
    notes.push(['info', '直连没有 79/38：DUID 里的 MAC 不会被当作报文 MAC，MAC 黑名单、私有 MAC 过滤与按 MAC 自动绑定都不适用。']);
  }
  return { route, head, opts, notes, layers, wire: { xid: xidOf(d, c, k, 3), msgType: meta.code, unicast: false } };
}

/* ---------- 公共校验 ---------- */
export function macNotes(c: DhcpClient): DhcpNote[] {
  const b0 = parseInt(c.mac.slice(0, 2), 16), out: DhcpNote[] = [];
  if (c.mac === '02:00:00:00:00:02') out.push(['warn', '这是探测豁免 MAC，会绕过私有 MAC、频控等策略，不适合用来验证策略。']);
  else if (b0 & 1) out.push(['danger', '这是组播 MAC，不能作为客户端地址。']);
  else if (b0 & 2) out.push(['danger', `MAC ${c.mac} 首字节带本地管理位，服务端 block_private_mac 会直接丢弃（探测 MAC 02:00:00:00:00:02 除外）。`]);
  return out;
}
export function dhcpPacket(d: DhcpSessionDraft, devices: HostDevice[], c: DhcpClient, k: number): DhcpPacket {
  const p = d.protocol === 'ipv6' ? build6(d, devices, c, k) : build4(d, devices, c, k);
  const macApplies = d.protocol !== 'ipv6' || (d.topo === 'relay' && d.relay6.some(l => l.o79));
  if (macApplies) p.notes.unshift(...macNotes(c));
  return p;
}

/* ---------- 执行计划（交给 Go dhcp.start） ---------- */
export type DhcpWireOpt = { code: number; hex?: string; hasHex?: boolean; ph?: string; head?: string; sub?: DhcpWireOpt[] };
export type DhcpPlanStep = { msg: string; state: string; expect: string; unicast: boolean; packet: { xid: string; flags?: number; ciaddr?: { v?: string; ph?: string }; giaddr?: string; hops?: number; chaddr?: string; msgType?: number; opts: DhcpWireOpt[] } };
export type DhcpPlan = {
  protocol: DhcpProtocol; iface: string; server: string; port: number; dest: DhcpDest;
  timeoutMs: number; retries: number; concurrency: number; capture: boolean; device: string;
  clients: { ip: string; mac: string; id: string; steps: DhcpPlanStep[] }[];
};
export const DHCP_RUN_LIMITS = { timeoutMs: [200, 60000], retries: [0, 10], concurrency: [1, 64] } as const;

function wireOpt(o: DhcpOpt): DhcpWireOpt {
  if (o.hex != null) return { code: o.code, hex: o.hex, hasHex: true };
  if (o.sub && o.head != null) return { code: o.code, head: o.head, sub: o.sub.map(wireOpt) };
  if (isPH(o.val)) return { code: o.code, ph: o.val.ph };
  throw Error(`选项 ${o.code} 没有可发送的值`);
}
function runNumber(raw: string, label: string, [min, max]: readonly [number, number]) {
  const t = String(raw ?? '').trim();
  if (!/^\d+$/.test(t) || Number(t) < min || Number(t) > max) throw Error(`${label}要是 ${min}–${max} 的整数。`);
  return Number(t);
}
// 只阻止无法发送的草稿；协议层面的危险提示仍在预览里，允许用来做反向测试。
export function dhcpPlanIssue(d: DhcpSessionDraft, clients: DhcpClients): string {
  if (clients.error) return clients.error;
  if (!d.steps.length) return '还没有步骤。';
  if (d.topo !== 'direct') return '中继模式的发送还没接入，请在「去向」切换到直连。';
  if (d.protocol === 'ipv6' && !d.iface) return 'DHCPv6 直连要用网卡的链路本地地址发组播，请先选择发送接口。';
  if (d.capture && !d.device) return '设备抓包需要先选择目标设备。';
  for (const r of [...d.sharedOptions, ...clients.rows.flatMap(c => c.opts)]) {
    const issue = optIssue(d.protocol, r);
    if (issue && (String(r.code ?? '').trim() || String(r.value ?? '').trim())) return `Options 里有错误：${issue}。`;
  }
  return '';
}
export function dhcpPlan(d: DhcpSessionDraft, devices: HostDevice[], clients: DhcpClients): DhcpPlan {
  const issue = dhcpPlanIssue(d, clients);
  if (issue) throw Error(issue);
  const srv = dhcpServer(d, devices);
  const port = runNumber(srv.port, '服务端端口', [1, 65535]);
  return {
    protocol: d.protocol, iface: d.iface, server: srv.addr, port, dest: d.dest,
    timeoutMs: runNumber(d.timeoutMs, '超时', DHCP_RUN_LIMITS.timeoutMs),
    retries: runNumber(d.retries, '重试次数', DHCP_RUN_LIMITS.retries),
    concurrency: runNumber(d.concurrency, '并发数', DHCP_RUN_LIMITS.concurrency),
    capture: d.capture, device: d.capture ? d.device : '',
    clients: clients.rows.map(c => ({
      ip: c.ip, mac: c.mac, id: c.id,
      steps: d.steps.map((st, k) => {
        const p = dhcpPacket(d, devices, c, k), w = p.wire;
        const opts = p.opts.filter(o => d.protocol === 'ipv6' || o.code !== 255).map(wireOpt);
        const packet: DhcpPlanStep['packet'] = { xid: w.xid, opts };
        if (d.protocol === 'ipv6') packet.msgType = w.msgType;
        else Object.assign(packet, { flags: w.flags, ciaddr: isPH(w.ciaddr) ? { ph: w.ciaddr.ph } : { v: w.ciaddr }, giaddr: w.giaddr, hops: w.hops, chaddr: w.chaddr });
        return { msg: st.msg, state: st.state, expect: st.expect, unicast: w.unicast, packet };
      })
    }))
  };
}

/* ---------- 读取与迁移 ---------- */
type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, fallback = '') => typeof v === 'string' ? v : fallback;
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => list.includes(v as T) ? v as T : fallback;
const KINDS = DHCP_OPT_KINDS.map(k => k[0]);
function optRows(v: unknown): DhcpOptRow[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw Error('DHCP Option 列表格式无效');
  return v.map(r => {
    if (!rec(r)) throw Error('DHCP Option 格式无效');
    return { id: str(r.id) || newId(), code: str(r.code), kind: pick(r.kind, KINDS, 'text'), value: str(r.value) };
  });
}
function addrSet(v: unknown, base: DhcpAddrSet): DhcpAddrSet {
  const s = rec(v) ? v : {};
  return { network: str(s.network, base.network), poolStart: str(s.poolStart, base.poolStart), poolEnd: str(s.poolEnd, base.poolEnd), exact: str(s.exact, base.exact) };
}
// 旧版配置页草稿按设备保存单个客户端字段；迁移时取当前客户端，能对应的字段尽量保留。
function migrateLegacy(v: Rec): Rec {
  const clients = rec(v.clients) ? v.clients : {};
  const focus = str(v.focus);
  const extra = Array.isArray(v.extraClients) ? v.extraClients.filter(rec) : [];
  const focused = extra.find(x => x.id === v.focusedClientId);
  const key = focused ? str(focused.id) : focus || Object.keys(clients)[0] || '';
  const f: Rec = (focused && rec(focused.fields) ? focused.fields : rec(clients[key]) ? clients[key] : rec(clients[Object.keys(clients)[0]]) ? clients[Object.keys(clients)[0]] as Rec : {});
  const get = (k: string) => str(f[k]).trim();
  const protocol: DhcpProtocol = get('protocol') === 'DHCPv6' ? 'ipv6' : 'ipv4';
  const device = focus || (Array.isArray(v.deviceIds) ? str(v.deviceIds[0]) : '');
  const d = newDhcpDraft(device, protocol);
  const relay = get('scenario') === '中继';
  const type = get('type').replace('INFORMATION_REQUEST', 'INFORMATION-REQUEST');
  const steps = v.mode !== 'flow' && dhMsgs(protocol)[type] ? [newStep(protocol, type)] : d.steps;
  const mac = get('chaddr') || get('ethSrcMac');
  const ip = protocol === 'ipv6' ? get('iaNaAddress') : (get('requestedIp') || get('ciaddr'));
  const na = get('requestIaNa') !== 'false', pd = get('requestIaPd') !== 'false' && !!get('iaPdPrefix');
  const legacyOpts = rec(v.options) && Array.isArray(v.options[key]) ? v.options[key] as unknown[] : [];
  const proto = protocol === 'ipv6' ? 'DHCPv6' : 'DHCPv4';
  return {
    ...d, topo: relay ? (protocol === 'ipv6' ? 'relay' : 'relay3') : 'direct',
    template: steps === d.steps ? d.template : '', steps,
    macStart: macInt(mac) !== null ? mac.toLowerCase().replace(/-/g, ':') : d.macStart,
    serverId: get('serverIdentifier'), serverDuid: get('serverDuid'),
    ...(ip ? { apply: 'exact', requestCount: '1', [protocol === 'ipv6' ? 'v6' : 'v4']: { ...d[protocol === 'ipv6' ? 'v6' : 'v4'], exact: ip } } : {}),
    ...(get('clientDuid') && ip ? { overrides: { [ip]: { duid: get('clientDuid') } } } : {}),
    ia: na && pd ? 'na+pd' : pd ? 'pd' : 'na', iaid: get('iaid') || d.iaid,
    relay4: { ...d.relay4, giaddr: get('giaddr') || d.relay4.giaddr, circuit: get('circuitId') || d.relay4.circuit, remote: get('remoteId'), linkSel: get('linkSelection') },
    relay6: [{ ...d.relay6[0], link: get('linkAddress') || d.relay6[0].link, ifaceId: get('interfaceId') || d.relay6[0].ifaceId }],
    sharedOptions: [...d.sharedOptions, ...legacyOpts.filter(rec).filter(o => o.protocol === proto && Number.isInteger(o.code)).map(o => ({ id: newId(), code: String(o.code), kind: 'text', value: str(o.value) }))]
  };
}
// 只保留白名单字段；类型不符时报错，不悄悄丢弃整份草稿。
export function normalizeDhcpDraft(value: unknown): DhcpSessionDraft {
  if (!rec(value)) throw Error('DHCP 草稿格式无效');
  const v = 'clients' in value || 'focus' in value ? migrateLegacy(value) : value;
  const protocol = pick(v.protocol, ['ipv4', 'ipv6'] as const, 'ipv4');
  const base = newDhcpDraft(str(v.device), protocol);
  const M = dhMsgs(protocol);
  if (v.steps !== undefined && !Array.isArray(v.steps)) throw Error('DHCP 步骤格式无效');
  const steps = Array.isArray(v.steps) ? v.steps.map(s => {
    if (!rec(s) || !M[str(s.msg)]) throw Error('DHCP 步骤格式无效');
    const meta = M[str(s.msg)];
    const state = protocol === 'ipv4' && s.msg === 'REQUEST' ? pick(s.state, DH_V4_STATES.map(x => x[0]), 'selecting') : '';
    return { id: str(s.id) || newId(), msg: str(s.msg), state, expect: meta.expect.includes(str(s.expect)) ? str(s.expect) : meta.expect[0] };
  }) : base.steps;
  const r4 = rec(v.relay4) ? v.relay4 : {};
  if (v.relay6 !== undefined && (!Array.isArray(v.relay6) || !v.relay6.length)) throw Error('DHCP 中继层格式无效');
  const relay6 = Array.isArray(v.relay6) ? v.relay6.map(l => {
    if (!rec(l)) throw Error('DHCP 中继层格式无效');
    return { src: str(l.src), link: str(l.link), ifaceId: str(l.ifaceId), o79: l.o79 === true };
  }) : base.relay6;
  if (v.overrides !== undefined && !rec(v.overrides)) throw Error('DHCP 单独设置格式无效');
  const overrides: Record<string, DhcpOverride> = {};
  for (const [ip, ov] of Object.entries(rec(v.overrides) ? v.overrides : {})) {
    if (!rec(ov)) throw Error('DHCP 单独设置格式无效');
    const clean: DhcpOverride = {};
    if (str(ov.mac)) clean.mac = str(ov.mac);
    if (str(ov.cid)) clean.cid = str(ov.cid);
    if (str(ov.duid)) clean.duid = str(ov.duid);
    const o = optRows(ov.options);
    if (o.length) clean.options = o;
    Object.defineProperty(overrides, ip, { value: clean, enumerable: true, writable: true, configurable: true });
  }
  return {
    protocol, topo: protocol === 'ipv6' ? pick(v.topo, ['direct', 'relay'] as const, 'direct') : pick(v.topo, ['direct', 'relay3', 'relay2'] as const, 'direct'),
    device: str(v.device), server: str(v.server), port: str(v.port), serverId: str(v.serverId), serverDuid: str(v.serverDuid),
    iface: str(v.iface), dest: pick(v.dest, ['broadcast', 'unicast'] as const, 'broadcast'),
    timeoutMs: str(v.timeoutMs, base.timeoutMs), retries: str(v.retries, base.retries), concurrency: str(v.concurrency, base.concurrency), capture: v.capture === true,
    apply: pick(v.apply, ['network', 'pool', 'exact'] as const, 'network'), requestCount: str(v.requestCount, base.requestCount),
    v4: addrSet(v.v4, base.v4), v6: addrSet(v.v6, base.v6),
    macStart: str(v.macStart, base.macStart), cidMode: pick(v.cidMode, ['mac', 'none'] as const, 'mac'), broadcast: v.broadcast === undefined ? true : v.broadcast === true,
    duidMode: pick(v.duidMode, ['ll', 'llt'] as const, 'll'), ia: pick(v.ia, ['na', 'pd', 'na+pd', 'ta'] as const, 'na'), iaid: str(v.iaid, base.iaid), pdLen: str(v.pdLen, base.pdLen), rapid: v.rapid === true,
    relay4: { giaddr: str(r4.giaddr, base.relay4.giaddr), src: str(r4.src), circuit: str(r4.circuit), remote: str(r4.remote), linkSel: str(r4.linkSel), opt118: str(r4.opt118) },
    relay6, template: DH_TPL[protocol].some(t => t[0] === v.template) ? str(v.template) : '', steps,
    sharedOptions: v.sharedOptions === undefined ? base.sharedOptions : optRows(v.sharedOptions), overrides
  };
}
