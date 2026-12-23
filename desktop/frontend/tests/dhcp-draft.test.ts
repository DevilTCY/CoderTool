import assert from 'node:assert/strict';
import test from 'node:test';
import { dhcpClients, dhcpPacket, dhcpPlan, dhcpPlanIssue, newDhcpDraft, newStep, normalizeDhcpDraft, optMessage, tplSteps, withProtocol, type DhcpOptRow, type DhcpSessionDraft } from '../src/features/dhcp-draft.ts';

const devices = [{ id: 'edge-a', host: '192.0.2.21' }];
const v4 = (patch: Partial<DhcpSessionDraft> = {}) => ({ ...newDhcpDraft('edge-a'), ...patch });
const v6 = (patch: Partial<DhcpSessionDraft> = {}) => ({ ...withProtocol(newDhcpDraft('edge-a'), 'ipv6'), ...patch });
const optVal = (p: ReturnType<typeof dhcpPacket>, code: number) => p.opts.find(o => o.code === code)?.val;

test('a network expands to host addresses with MACs counted up from the start MAC', () => {
  const clients = dhcpClients(v4());
  assert.equal(clients.error, undefined);
  assert.equal(clients.total, 4);
  assert.deepEqual(clients.rows.map(r => [r.ip, r.mac]), [['192.0.2.1', '00:11:22:00:00:01'], ['192.0.2.2', '00:11:22:00:00:02'], ['192.0.2.3', '00:11:22:00:00:03'], ['192.0.2.4', '00:11:22:00:00:04']]);
  assert.equal(clients.rows[0].id, '01001122000001');
  assert.equal(clients.span, '192.0.2.0/28 · 192.0.2.1 – 192.0.2.4');
});

test('request count, /31 and /32, pools and exact lists follow the address rules', () => {
  assert.match(dhcpClients(v4({ v4: { ...v4().v4, network: '192.0.2.0/30' }, requestCount: '3' })).error || '', /只有 2 个/);
  assert.equal(dhcpClients(v4({ v4: { ...v4().v4, network: '192.0.2.8/32' }, requestCount: '1' })).rows[0].ip, '192.0.2.8');
  assert.equal(dhcpClients(v4({ v4: { ...v4().v4, network: '192.0.2.8/31' }, requestCount: '2' })).total, 2);
  assert.match(dhcpClients(v4({ apply: 'pool', v4: { ...v4().v4, poolStart: '192.0.2.40', poolEnd: '192.0.2.10' } })).error || '', /结束地址/);
  const exact = dhcpClients(v4({ apply: 'exact', v4: { ...v4().v4, exact: '192.0.2.5\n192.0.2.5, 192.0.2.6' } }));
  assert.deepEqual(exact.rows.map(r => r.ip), ['192.0.2.5', '192.0.2.6']);
  assert.match(dhcpClients(v4({ apply: 'exact', v4: { ...v4().v4, exact: '192.0.2.5 300.1.1.1' } })).error || '', /300\.1\.1\.1/);
  assert.match(dhcpClients(v4({ macStart: '00:11:22' })).error || '', /起始 MAC/);
});

test('IPv6 networks expand from the first host with DUID-LL derived from the MAC', () => {
  const clients = dhcpClients(v6());
  assert.deepEqual(clients.rows.map(r => r.ip), ['2001:db8:10::1', '2001:db8:10::2', '2001:db8:10::3', '2001:db8:10::4']);
  assert.equal(clients.rows[0].id, '00030001001122000001');
  assert.equal(dhcpClients(v6({ duidMode: 'llt' })).rows[0].id, '000100012b6a5c00001122000001');
});

test('per-client overrides replace the MAC and identity of that client only', () => {
  const clients = dhcpClients(v4({ overrides: { '192.0.2.2': { mac: '00:aa:bb:cc:dd:ee', cid: 'ff:01' } } }));
  assert.equal(clients.rows[1].mac, '00:aa:bb:cc:dd:ee');
  assert.equal(clients.rows[1].id, 'ff01');
  assert.equal(clients.rows[1].macOv && clients.rows[1].idOv, true);
  assert.equal(clients.rows[2].mac, '00:11:22:00:00:03');
});

test('DORA: DISCOVER hints 50, the SELECTING REQUEST takes 50 and 54 from the OFFER and reuses the xid', () => {
  const d = v4(), c = dhcpClients(d).rows[0];
  const discover = dhcpPacket(d, devices, c, 0), request = dhcpPacket(d, devices, c, 1);
  assert.equal(optVal(discover, 50), '192.0.2.1');
  assert.equal(discover.route.dst, '255.255.255.255:67');
  assert.deepEqual(optVal(request, 50), { ph: 'OFFER.yiaddr' });
  assert.deepEqual(optVal(request, 54), { ph: 'OFFER.Server-ID' });
  assert.equal(discover.head.find(h => h[0] === 'xid')?.[1], request.head.find(h => h[0] === 'xid')?.[1]);
});

test('REQUEST states, RELEASE and INFORM place the address where the server expects it', () => {
  const base = v4(), c = dhcpClients(base).rows[0];
  const one = (msg: string, state?: string) => dhcpPacket({ ...base, steps: [newStep('ipv4', msg, state)] }, devices, c, 0);
  const reboot = one('REQUEST', 'init-reboot');
  assert.equal(optVal(reboot, 50), '192.0.2.1');
  assert.equal(optVal(reboot, 54), undefined);
  const renew = one('REQUEST', 'renew');
  assert.equal(renew.head.find(h => h[0] === 'ciaddr')?.[1], '192.0.2.1');
  assert.equal(renew.route.dst, '192.0.2.21:67');
  assert.ok(one('RELEASE').notes.some(n => n[0] === 'warn' && n[1].includes('真实租约')));
  assert.ok(one('INFORM').notes.some(n => n[1].includes('51/58/59')));
  const selecting = one('REQUEST', 'selecting');
  assert.ok(selecting.notes.some(n => n[0] === 'danger' && n[1].includes('SELECTING 必须带 54')));
});

test('private MACs are flagged for v4, the probe MAC is only a warning', () => {
  const d = v4({ macStart: '02:11:22:00:00:01' }), c = dhcpClients(d).rows[0];
  assert.ok(dhcpPacket(d, devices, c, 0).notes.some(n => n[0] === 'danger' && n[1].includes('block_private_mac')));
  const probe = v4({ macStart: '02:00:00:00:00:02' });
  const notes = dhcpPacket(probe, devices, dhcpClients(probe).rows[0], 0).notes;
  assert.ok(notes.some(n => n[0] === 'warn' && n[1].includes('探测豁免')));
  assert.ok(!notes.some(n => n[0] === 'danger'));
});

test('a three-layer relay sets giaddr, hops and Option 82 sub-options', () => {
  const d = v4({ topo: 'relay3', relay4: { ...v4().relay4, remote: 'sw-01', linkSel: '192.0.2.0' } }), c = dhcpClients(d).rows[0];
  const p = dhcpPacket(d, devices, c, 0);
  assert.equal(p.head.find(h => h[0] === 'giaddr')?.[1], '198.51.100.1');
  assert.equal(p.head.find(h => h[0] === 'hops')?.[1], '1');
  assert.equal(p.route.src, '198.51.100.1:67');
  assert.deepEqual(p.opts.find(o => o.code === 82)?.sub?.map(s => s.code), [1, 2, 5]);
});

test('IPv6 SOLICIT/REQUEST carry SERVERID only when required, and INFORMATION-REQUEST carries no IA', () => {
  const d = v6(), c = dhcpClients(d).rows[0];
  const solicit = dhcpPacket(d, devices, c, 0), request = dhcpPacket(d, devices, c, 1);
  assert.equal(solicit.opts.some(o => o.code === 2), false);
  assert.equal(solicit.route.dst, '[ff02::1:2]:547');
  assert.equal(solicit.route.src, '[fe80::211:22ff:fe00:1]:546');
  assert.deepEqual(optVal(request, 2), { ph: 'ADVERTISE.SERVERID' });
  const renew = dhcpPacket({ ...d, steps: [newStep('ipv6', 'RENEW')] }, devices, c, 0);
  assert.ok(renew.notes.some(n => n[0] === 'danger' && n[1].includes('SERVERID')));
  const info = dhcpPacket({ ...d, steps: [newStep('ipv6', 'INFORMATION-REQUEST')] }, devices, c, 0);
  assert.equal(info.opts.some(o => [3, 4, 25].includes(o.code)), false);
});

test('IPv6 relay layers compute peer addresses and only 79 exposes the MAC', () => {
  const d = v6({ topo: 'relay', server: '2001:db8:ffff::10', relay6: [{ src: '2001:db8:ffff::1', link: '::', ifaceId: '', o79: false }, { src: '2001:db8:ffff::2', link: '2001:db8:10::1', ifaceId: 'eth0/1', o79: true }] });
  const c = dhcpClients(d).rows[0];
  const p = dhcpPacket(d, devices, c, 0);
  assert.deepEqual(p.layers.map(l => [l.n, l.hop, l.peer]), [[1, 1, '2001:db8:ffff::2'], [2, 0, 'fe80::211:22ff:fe00:1']]);
  assert.equal(p.route.src, '2001:db8:ffff::1:547');
  assert.ok(p.notes.some(n => n[1].includes('L2 relay')));
});

test('rapid template sets SOLICIT to expect a Rapid REPLY', () => {
  assert.deepEqual(tplSteps('ipv6', 'rapid', true).map(s => [s.msg, s.expect]), [['SOLICIT', 'REPLY（Rapid）']]);
  assert.deepEqual(tplSteps('ipv4', 'dora').map(s => [s.msg, s.state]), [['DISCOVER', ''], ['REQUEST', 'selecting']]);
});

test('option rows reject generated codes and warn about batch-wide 50/61/54', () => {
  const row = (code: string, kind: DhcpOptRow['kind'], value: string): DhcpOptRow => ({ id: code, code, kind, value });
  assert.equal(optMessage('ipv4', row('53', 'text', 'x'), 'all').cls, 'bad');
  assert.equal(optMessage('ipv6', row('25', 'hex', '00'), 'all').cls, 'bad');
  assert.equal(optMessage('ipv4', row('50', 'ipv4', '192.0.2.9'), 'all').cls, 'warn');
  assert.equal(optMessage('ipv4', row('50', 'ipv4', '192.0.2.9'), 'ov').cls, '');
  assert.equal(optMessage('ipv4', row('12', 'hex', 'abc'), 'all').cls, 'bad');
  assert.equal(optMessage('ipv4', row('', 'text', ''), 'all').text, '');
});

test('normalization keeps only allowlisted fields and migrates the old config-page draft', () => {
  const clean = normalizeDhcpDraft({ ...v4({ server: '192.0.2.30' }), password: 'do-not-save', relay4: { ...v4().relay4, token: 'do-not-save' }, overrides: { '192.0.2.1': { mac: '00:11:22:00:00:09', privateKey: 'do-not-save' } } });
  assert.equal(JSON.stringify(clean).includes('do-not-save'), false);
  assert.equal(clean.server, '192.0.2.30');
  assert.equal(clean.overrides['192.0.2.1'].mac, '00:11:22:00:00:09');
  assert.throws(() => normalizeDhcpDraft({ ...v4(), steps: [{ msg: 'SOLICIT' }] }), /步骤/);
  const legacy = normalizeDhcpDraft({ deviceIds: ['a'], focus: 'a', clients: { a: { protocol: 'DHCPv4', scenario: '中继', type: 'REQUEST', giaddr: '198.51.100.9', requestedIp: '192.0.2.77', token: 'do-not-save' } } });
  assert.equal(legacy.device, 'a');
  assert.equal(legacy.topo, 'relay3');
  assert.equal(legacy.relay4.giaddr, '198.51.100.9');
  assert.equal(legacy.v4.exact, '192.0.2.77');
  assert.deepEqual(legacy.steps.map(s => [s.msg, s.state]), [['REQUEST', 'selecting']]);
  assert.equal(JSON.stringify(legacy).includes('do-not-save'), false);
});

test('the run plan expands every client and step, leaves runtime values as placeholders and keeps the xid group', () => {
  const d = v4({ steps: tplSteps('ipv4', 'dora-release') });
  const plan = dhcpPlan(d, devices, dhcpClients(d));
  assert.equal(plan.clients.length, 4);
  assert.equal(plan.server, '192.0.2.21');
  assert.equal(plan.port, 67);
  assert.deepEqual([plan.timeoutMs, plan.retries, plan.concurrency, plan.capture], [3000, 2, 8, false]);
  const [disc, req, rel] = plan.clients[0].steps;
  assert.equal(disc.packet.flags, 0x8000);
  assert.equal(disc.unicast, false);
  assert.deepEqual(disc.packet.ciaddr, { v: '0.0.0.0' });
  assert.equal(disc.packet.opts.some(o => o.code === 255), false);
  assert.deepEqual(disc.packet.opts.find(o => o.code === 50), { code: 50, hex: 'c0000201', hasHex: true });
  assert.equal(req.packet.xid, disc.packet.xid);
  assert.deepEqual(req.packet.opts.find(o => o.code === 50), { code: 50, ph: 'OFFER.yiaddr' });
  assert.deepEqual(req.packet.opts.find(o => o.code === 54), { code: 54, ph: 'OFFER.Server-ID' });
  assert.equal(rel.unicast, true);
  assert.deepEqual(rel.packet.ciaddr, { ph: 'ACK.yiaddr' });
  assert.equal(rel.expect, '无响应');
});

test('IPv6 plans carry IA heads so the backend can rebuild IAs around runtime addresses', () => {
  const d = v6({ iface: 'eth0', ia: 'na+pd' });
  const plan = dhcpPlan(d, devices, dhcpClients(d));
  const req = plan.clients[0].steps[1];
  assert.equal(req.packet.msgType, 3);
  assert.equal(req.packet.xid.length, 6);
  const na = req.packet.opts.find(o => o.code === 3)!;
  assert.equal(na.head, '000000010000000000000000');
  assert.deepEqual(na.sub, [{ code: 5, ph: 'ADVERTISE.IAADDR' }]);
  assert.deepEqual(req.packet.opts.find(o => o.code === 2), { code: 2, ph: 'ADVERTISE.SERVERID' });
  const solicit = plan.clients[0].steps[0];
  assert.equal(solicit.packet.opts.find(o => o.code === 3)?.hex?.length, 2 * (12 + 4 + 24));
});

test('drafts that cannot be sent explain why', () => {
  assert.match(dhcpPlanIssue(v4({ topo: 'relay3' }), dhcpClients(v4())), /中继/);
  assert.match(dhcpPlanIssue(v6(), dhcpClients(v6())), /网卡/);
  assert.match(dhcpPlanIssue(v4({ capture: true, device: '' }), dhcpClients(v4())), /目标设备/);
  assert.match(dhcpPlanIssue(v4({ steps: [] }), dhcpClients(v4())), /步骤/);
  assert.throws(() => dhcpPlan(v4({ timeoutMs: '50' }), devices, dhcpClients(v4())), /超时/);
  assert.equal(normalizeDhcpDraft({ ...v4(), dest: 'unicast', capture: true, iface: 'eth1' }).dest, 'unicast');
  assert.equal(normalizeDhcpDraft({ protocol: 'ipv4', dest: 'bogus' }).dest, 'broadcast');
});
