import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyRegistry, normalizeRegistry, normalizePayload, readRegistry, writeRegistry, storageKey, defaultPayload, resolveSelection, missingDevices, profileDevices } from '../src/features/configs/model.ts';
const draft = (id = 'local:a', category: 'sync' | 'dhcp' = 'sync') => ({ id, category, name: '配置3.15.2', description: '', updatedAt: '2026-11-09T00:00:00Z', payload: defaultPayload(category) });
test('registry validates schema, migrates v0, and preserves corrupt source on read', () => {
  const state = { ...emptyRegistry(), drafts: [draft()] };
  assert.equal(normalizeRegistry({ ...state, version: 0 }).version, 1);
  assert.throws(() => normalizeRegistry({ ...state, version: 9 }), /版本/);
  assert.throws(() => normalizeRegistry({ ...state, drafts: [draft(), draft()] }), /格式/);
  let raw = '{bad-json';
  const read = readRegistry({ getItem: key => { assert.equal(key, storageKey); return raw; } });
  assert.ok(read.error); assert.deepEqual(read.state, emptyRegistry()); assert.equal(raw, '{bad-json');
  raw = JSON.stringify({ ...state, drafts: [{ ...draft(), payload: { deviceIds: ['a'], clients: null } }] });
  assert.ok(readRegistry({ getItem: () => raw }).error);
});
test('normalization and export discard unknown credential fields and prototype keys', () => {
  const payload = { ...defaultPayload('dhcp'), serverDuid: '00:01', token: 'do-not-save', relay4: { ...(defaultPayload('dhcp') as Record<string, any>).relay4, password: 'do-not-save' }, overrides: { '192.0.2.1': { duid: '0003', Authorization: 'do-not-save' } }, privateKey: 'do-not-save' };
  const state = normalizeRegistry({ ...emptyRegistry(), password: 'do-not-save', token: 'do-not-save', drafts: [{ ...draft('local:d', 'dhcp'), password: 'do-not-save', payload }] });
  const encoded = JSON.stringify(state);
  assert.equal(encoded.includes('do-not-save'), false);
  assert.equal(encoded.includes('00:01'), true);
  const legacy = normalizeRegistry({ ...emptyRegistry(), drafts: [{ ...draft('local:d', 'dhcp'), payload: { deviceIds: ['a'], focus: 'a', clients: { a: { protocol: 'DHCPv6', token: 'do-not-save' } } } }] });
  assert.equal((legacy.drafts[0].payload as { protocol: string }).protocol, 'ipv6');
  assert.equal(JSON.stringify(legacy).includes('do-not-save'), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.throws(() => normalizePayload('sync', { ...defaultPayload('sync'), deviceIds: ['a', 'a'] }), /引用/);
});
test('storage failures surface without producing a successful state', () => {
  const state = emptyRegistry();
  assert.throws(() => writeRegistry({ setItem: () => { throw Error('quota'); } }, state), /quota/);
  assert.deepEqual(state, emptyRegistry());
  let written = '';
  writeRegistry({ setItem: (key, value) => { assert.equal(key, storageKey); written = value; } }, { ...state, drafts: [draft()] });
  assert.equal(normalizeRegistry(JSON.parse(written)).drafts.length, 1);
});
test('explicit selection, cleared selection, and category defaults remain independent', () => {
  const defaults = { log: 'disk:log-a', sync: 'local:s', build: 'disk:b', dhcp: 'local:d' };
  const explicit = { log: 'disk:log-b', sync: '' };
  assert.equal(resolveSelection('log', explicit, defaults), 'disk:log-b');
  assert.equal(resolveSelection('sync', explicit, defaults), '');
  assert.equal(resolveSelection('build', explicit, defaults), 'disk:b');
  assert.equal(resolveSelection('dhcp', {}, {}), '');
  assert.equal(defaults.log, 'disk:log-a');
});
test('deleted device references are never replaced and merged profiles include publish devices', () => {
  const devices = [{ id: 'a', host: 'example', port: 22, user: 'root' }];
  assert.deepEqual(missingDevices(['a', 'deleted'], devices), ['deleted']);
  assert.deepEqual(profileDevices({ builder: { device: 'a' }, server: { nodes: [{ device: 'deleted' }, { device: 'a' }] } }), ['a', 'deleted']);
  assert.deepEqual(profileDevices({ device: 'a', files: [] }), ['a']);
});

test('execution preferences round-trip per file with an allowlist and no embedded credentials',()=>{const state={...emptyRegistry(),execution:{'disk:a.log.yaml':{category:'log',range:'自定义',from:'2026-11-09T10:00',to:'2026-11-09T11:00',picks:{node:['dhcp']},password:'discard'},'disk:b.build.yaml':{category:'build',files:['app'],servers:['target.server.yaml'],restore:false,backup:true,token:'discard'}}};const actual=normalizeRegistry(state);assert.equal(actual.execution?.['disk:a.log.yaml'].category,'log');assert.equal(actual.execution?.['disk:b.build.yaml'].category,'build');assert.equal(JSON.stringify(actual).includes('discard'),false);assert.throws(()=>normalizeRegistry({...state,execution:{'disk:a':{...state.execution['disk:a.log.yaml'],from:'bad-time'}}}),/时间/);});
