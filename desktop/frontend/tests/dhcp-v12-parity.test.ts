// 把 v12 原型（CoderTool-v12-Atlas-dhcp-session.html）里的 DHCP 草稿逻辑原样抽出来执行，
// 在随机草稿上和 features/dhcp-draft.ts 逐字段对比客户端名单与每一步报文预览。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { dhcpClients, dhcpPacket, newDhcpDraft, tplSteps, DH_TPL, dhMsgs, newStep, type DhcpSessionDraft } from '../src/features/dhcp-draft.ts';

const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../../CoderTool-v12-Atlas-dhcp-session.html'), 'utf8');
const from = html.indexOf('const DHCP_APPLY=');
const to = html.indexOf('/* ---------- 状态写入 ---------- */');
assert.ok(from > 0 && to > from, '找不到 v12 DHCP 逻辑段');
const proto = new Function('s', 'uid', 'esc', html.slice(from, to).replace('if(!s.dhcp.steps)dhcpDefaults(s.dhcp.protocol||\'ipv4\');', '') + '\nreturn { dhcpClients, dhPacket, dhcpDefaults };');

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const devices = [{ id: 'edge-a', host: '192.0.2.21' }, { id: 'edge-b', host: '198.51.100.7' }];

function randomDraft(): DhcpSessionDraft {
  const protocol = pick(['ipv4', 'ipv6'] as const), v6 = protocol === 'ipv6';
  const d = newDhcpDraft(pick(['edge-a', 'edge-b', '']), protocol);
  d.topo = v6 ? pick(['direct', 'relay'] as const) : pick(['direct', 'relay3', 'relay2'] as const);
  d.server = pick(['', v6 ? '2001:db8:ffff::10' : '192.0.2.99']);
  d.port = pick(['', '6767']);
  d.serverId = pick(['', '192.0.2.21', 'bad']);
  d.serverDuid = pick(['', '000100012b6a5c00001122334455', 'zz']);
  d.apply = pick(['network', 'pool', 'exact'] as const);
  d.requestCount = pick(['1', '3', '9', '0', '600']);
  if (v6) d.v6 = { ...d.v6, network: pick(['2001:db8:10::/64', '2001:db8:10::5/128', 'x/64']), poolStart: pick(['2001:db8:10::100', '2001:db8:10::1fe']), exact: pick(['2001:db8:10::100\n2001:db8:10::108', '2001:db8::1 2001:db8::1, bad']) };
  else d.v4 = { ...d.v4, network: pick(['192.0.2.0/28', '192.0.2.8/31', '192.0.2.8/32', '10.0.0.0/8', '192.0.2.0/33']), poolStart: pick(['192.0.2.10', '192.0.2.39']), exact: pick(['192.0.2.100\n192.0.2.108', '192.0.2.5 300.1.1.1']) };
  d.macStart = pick(['00:11:22:00:00:01', '02:11:22:00:00:01', '01:00:5e:00:00:01', '02:00:00:00:00:01', 'ff:ff:ff:ff:ff:fe']);
  d.cidMode = pick(['mac', 'none'] as const);
  d.broadcast = rnd() < 0.5;
  d.duidMode = pick(['ll', 'llt'] as const);
  d.ia = pick(['na', 'pd', 'na+pd', 'ta'] as const);
  d.iaid = pick(['1', '0', '4294967296', 'x']);
  d.pdLen = pick(['56', '200', '']);
  d.rapid = rnd() < 0.3;
  d.relay4 = { giaddr: pick(['198.51.100.1', '', 'bad']), src: pick(['', '198.51.100.9']), circuit: pick(['eth0/1', '']), remote: pick(['', 'sw-01']), linkSel: pick(['', '192.0.2.1', 'nope']), opt118: pick(['', '192.0.2.0']) };
  d.relay6 = Array.from({ length: pick([1, 2]) }, () => ({ src: pick(['', '2001:db8:ffff::2']), link: pick(['', '2001:db8:10::1', 'fe80::1', 'bad']), ifaceId: pick(['', 'eth0/1']), o79: rnd() < 0.5 }));
  const M = dhMsgs(protocol);
  if (rnd() < 0.5) { const t = pick(DH_TPL[protocol]); d.steps = tplSteps(protocol, t[0], d.rapid); d.template = t[0]; }
  else d.steps = Array.from({ length: pick([1, 2, 3, 4]) }, () => { const st = newStep(protocol, pick(Object.keys(M)), undefined, d.rapid); st.expect = pick(M[st.msg].expect); if (!v6 && st.msg === 'REQUEST') st.state = pick(['selecting', 'init-reboot', 'renew', 'rebind']); return st; });
  const optRow = () => ({ id: String(rnd()), code: pick(['', '12', '50', '53', '54', '61', '60', '1', '23', '300', 'x']), kind: pick(['text', 'ipv4', 'ipv6', 'seconds', 'hex', 'codes', 'empty'] as const), value: pick(['', 'demo', '192.0.2.10', '2001:db8::1', '3600', '0c0d', '1 3 6', 'zz']) });
  d.sharedOptions = Array.from({ length: pick([0, 1, 2, 3]) }, optRow);
  const first = v6 ? '2001:db8:10::1' : '192.0.2.1';
  if (rnd() < 0.5) d.overrides = { [first]: { mac: pick(['', '00:aa:bb:cc:dd:ee', 'bad']), cid: pick(['', 'ff:01']), duid: pick(['', '0003000100aabbccddee']), options: Array.from({ length: pick([0, 1, 2]) }, optRow) } };
  return d;
}

// 原型只认识自己的字段；实现额外附带的发送描述（wire、IA head）不属于 v12 预览。
const strip = (p: ReturnType<typeof dhcpPacket>) => {
  const opt = (o: any): any => { const { head, ...rest } = o; return { ...rest, sub: o.sub ? o.sub.map(opt) : undefined }; };
  const { wire, ...rest } = p as any;
  return JSON.parse(JSON.stringify({ ...rest, opts: rest.opts.map(opt), layers: rest.layers.map((l: any) => ({ ...l, opts: l.opts.map(opt) })) }));
};

test('v12 原型与实现在随机草稿上生成完全相同的客户端和报文预览', () => {
  let compared = 0;
  for (let n = 0; n < 1500; n++) {
    const d = randomDraft();
    const s = { dhcp: { ...structuredClone(d), pick: 0, stepAt: 0, editing: '' }, devices };
    const v12 = proto(s, (p: string) => p + rnd(), (x: unknown) => String(x));
    const want = v12.dhcpClients(), got = dhcpClients(d);
    assert.deepEqual(got, want, `客户端不一致：${JSON.stringify(d)}`);
    for (const c of got.rows.slice(0, 3)) for (let k = 0; k < d.steps.length; k++) {
      assert.deepEqual(strip(dhcpPacket(d, devices, c, k)), JSON.parse(JSON.stringify(v12.dhPacket(c, k))), `报文不一致：第 ${k + 1} 步 ${d.steps[k].msg}，草稿 ${JSON.stringify(d)}`);
      compared++;
    }
  }
  assert.ok(compared > 1000, `只比较了 ${compared} 包`);
});

test('切换协议后的默认草稿与 v12 dhcpDefaults 一致', () => {
  for (const protocol of ['ipv4', 'ipv6'] as const) {
    const s: any = { dhcp: {}, devices };
    proto(s, (p: string) => p, String).dhcpDefaults(protocol);
    const d = newDhcpDraft('edge-a', protocol);
    assert.equal(d.template, s.dhcp.template);
    assert.equal(d.topo, s.dhcp.topo);
    assert.equal(d.rapid, s.dhcp.rapid);
    assert.deepEqual(d.steps.map(x => [x.msg, x.state, x.expect]), s.dhcp.steps.map((x: any) => [x.msg, x.state, x.expect]));
    assert.deepEqual(d.sharedOptions.map(x => [x.code, x.kind, x.value]), s.dhcp.sharedOptions.map((x: any) => [x.code, x.kind, x.value]));
  }
});
