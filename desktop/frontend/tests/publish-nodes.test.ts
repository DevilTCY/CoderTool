import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPublishFiles, dropUnsavedFiles, ensurePublishFiles, extractShared, mutableNodes, publishDraftError, publishFormErrors, resolvePublish, seedPublishRows, suggestShared, type PublishForm } from '../src/features/publish-nodes.ts';

const devices = [{ id: 'edge-a', host: '192.0.2.21', port: 22, user: 'root' }, { id: 'edge-b', host: '192.0.2.22', port: 22, user: 'root' }, { id: 'ci', host: '192.0.2.20', port: 22, user: 'root' }];
const nodes = [{ device: 'edge-a', files: [{ name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false }] }];

test('rows only offer files the node does not publish yet and pre-tick the selected ones', () => {
  assert.deepEqual(seedPublishRows(['agent', 'worker'], [], ['agent']), { agent: true, worker: false });
  assert.deepEqual(seedPublishRows(['agent', 'worker'], ['agent'], []), { worker: false });
});

test('a missing shared setting reuses the most common node path of the same file', () => {
  const legacy = [...nodes, { device: 'edge-b', files: [{ name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false }] }, { device: 'ci', files: [{ name: 'agent', stage: 'x', path: '/srv/agent' }] }];
  assert.deepEqual(suggestShared(legacy, 'agent'), { name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false });
  assert.deepEqual(suggestShared(legacy, 'worker'), { name: 'worker', stage: '替换文件', path: '', restart: true });
});

test('form errors cover device and file choice', () => {
  const form: PublishForm = { node: null, device: 'edge-a', rows: { agent: true } };
  assert.ok(publishFormErrors(form, nodes, devices).messages.includes('发布节点 edge-a 已在本配置中'));
  assert.deepEqual(publishFormErrors({ node: null, device: '', rows: {} }, nodes, devices).messages, ['请选择发布设备', '请至少选择一个文件']);
  assert.equal(publishFormErrors({ node: null, device: 'ci', rows: { agent: true } }, nodes, devices).messages.length, 0);
});

test('adding a node writes names only and keeps the path in the shared list', () => {
  const combined: Record<string, unknown> = { builder: { device: 'ci' }, server: { files: [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }], nodes: [] } };
  addPublishFiles(combined, { node: null, device: 'edge-b', rows: { agent: true, worker: true, extra: false } });
  const server = combined.server as Record<string, unknown>;
  assert.deepEqual(server.nodes, [{ device: 'edge-b', files: [{ name: 'agent' }, { name: 'worker' }] }]);
  assert.deepEqual(server.files, [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }, { name: 'worker', stage: '替换文件', path: '', restart: true }]);
});

test('picking an artifact adds it to every node, and unpicking only removes unsaved entries', () => {
  const saved = { files: [{ name: 'agent', stage: 'app', path: '/opt/agent' }], nodes: [{ device: 'edge-a', files: [{ name: 'agent' }] }, { device: 'edge-b', files: [{ name: 'worker', stage: 'w', path: '/opt/worker' }] }] };
  const draft = structuredClone(saved) as Record<string, unknown>;
  assert.equal(ensurePublishFiles(draft, ['agent', 'worker']), true);
  assert.deepEqual(mutableNodes(draft).map(node => node.files.map(file => file.name)), [['agent', 'worker'], ['worker', 'agent']]);
  assert.equal(ensurePublishFiles(draft, ['agent']), false);
  dropUnsavedFiles(draft, saved, ['agent', 'worker']);
  assert.deepEqual(draft, saved);
});

test('extracting moves matching node paths into the shared list and keeps different ones', () => {
  const draft: Record<string, unknown> = { nodes: [
    { device: 'a', files: [{ name: 'agent', stage: 'app', path: '/opt/agent' }] },
    { device: 'b', files: [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }] },
    { device: 'c', files: [{ name: 'agent', stage: 'app', path: '/srv/agent' }] }
  ] };
  assert.equal(extractShared(draft), 2);
  assert.deepEqual(draft.files, [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }]);
  assert.deepEqual(mutableNodes(draft).map(node => node.files[0]), [{ name: 'agent' }, { name: 'agent' }, { name: 'agent', stage: 'app', path: '/srv/agent' }]);
  assert.equal(resolvePublish(draft.files as never, { name: 'agent' })?.path, '/opt/agent');
});

test('draft errors block saving configs the backend would reject', () => {
  assert.equal(publishDraftError('a.server.yaml', { nodes: [] }), 'a.server.yaml：请至少配置一个发布节点');
  assert.equal(publishDraftError('a', { nodes: [{ device: 'ci', files: [] }] }), 'a：发布节点 ci 请至少配置一个文件');
  assert.equal(publishDraftError('a', { nodes: [{ device: 'ci', files: [{ name: 'x', stage: 's', path: 'x' }] }] }), 'a：ci / x 的发布目标路径必须是以 / 开头的绝对路径');
  assert.equal(publishDraftError('a', { nodes: [{ device: 'ci', files: [{ name: 'x' }] }] }), 'a：ci / x 在公共发布配置中没有设置');
  assert.equal(publishDraftError('a', { files: [{ name: 'x', stage: 's', path: '' }], nodes: [{ device: 'ci', files: [{ name: 'x' }] }] }), 'a：公共发布配置 x 的发布目标路径必须是以 / 开头的绝对路径');
  assert.equal(publishDraftError('a', { server: { nodes } }), '');
});
