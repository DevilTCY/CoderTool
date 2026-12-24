import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addShared, dropLegacyNodes, publishDraftError, sharedOf, suggestShared } from '../src/features/publish-nodes.ts';

const nodes = [{ device: 'edge-a', files: [{ name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false }] }];

test('a missing shared setting reuses the most common node path of the same file', () => {
  const legacy = [...nodes, { device: 'edge-b', files: [{ name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false }] }, { device: 'ci', files: [{ name: 'agent', stage: 'x', path: '/srv/agent' }] }];
  assert.deepEqual(suggestShared(legacy, 'agent'), { name: 'agent', stage: 'app', path: '/opt/agent', backupPath: '/backup', restart: false });
  assert.deepEqual(suggestShared(legacy, 'worker'), { name: 'worker', stage: '替换文件', path: '', restart: true });
});

test('adding a publish file writes only the shared list of a combined profile', () => {
  const combined: Record<string, unknown> = { builder: { device: 'ci' }, server: { files: [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }] } };
  assert.equal(addShared(combined, 'worker'), true);
  assert.equal(addShared(combined, 'worker'), false);
  assert.deepEqual(sharedOf(combined).map(file => file.name), ['agent', 'worker']);
  assert.equal((combined.server as Record<string, unknown>).nodes, undefined);
});

test('dropping legacy nodes keeps their paths as publish files', () => {
  const draft: Record<string, unknown> = { nodes: [
    { device: 'a', files: [{ name: 'agent', stage: 'app', path: '/opt/agent' }] },
    { device: 'b', files: [{ name: 'agent', stage: 'app', path: '/opt/agent' }] },
    { device: 'c', files: [{ name: 'agent', stage: 'app', path: '/srv/agent' }, { name: 'worker' }] }
  ] };
  assert.equal(dropLegacyNodes(draft), 2);
  assert.equal(draft.nodes, undefined);
  assert.deepEqual(draft.files, [{ name: 'agent', stage: 'app', path: '/opt/agent', restart: true }, { name: 'worker', stage: '替换文件', path: '', restart: true }]);
});

test('draft errors block saving configs the backend would reject', () => {
  assert.equal(publishDraftError('a.server.yaml', {}), 'a.server.yaml：请至少配置一个发布文件');
  assert.equal(publishDraftError('a', { files: [{ name: 'x', stage: 's', path: '' }] }), 'a：发布文件 x 的发布目标路径必须是以 / 开头的绝对路径');
  assert.equal(publishDraftError('a', { files: [{ name: 'x', stage: 's', path: '/opt/x' }] }), '');
  assert.equal(publishDraftError('a', { nodes: [{ device: 'ci', files: [{ name: 'x' }] }] }), 'a：旧发布节点 ci / x 无效，请移除旧节点列表');
  assert.equal(publishDraftError('a', { server: { nodes } }), '');
});
