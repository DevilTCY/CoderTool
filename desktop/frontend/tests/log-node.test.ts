import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultNodeLogs } from '../src/features/log-node.ts';

test('a new log node starts with the three builtin types and their default patterns', () => {
  const logs = defaultNodeLogs('/usr/local/appdata/normal/log');
  assert.deepEqual(logs.map(log => log.type), ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker']);
  for (const log of logs) {
    assert.equal(log.directory, '/usr/local/appdata/normal/log');
    assert.deepEqual(log.patterns, ['*.log', '*.log.[0-9]', '*.log.*.gz']);
    assert.equal(log.timestampRegex, '');
    assert.equal(log.timestampLayout, '');
  }
  logs[0].patterns.push('extra');
  assert.deepEqual(logs[1].patterns, ['*.log', '*.log.[0-9]', '*.log.*.gz']);
});
