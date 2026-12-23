import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintsDiffer, forgetConfirm, forgetFoot, forgetMode, forgetSubtitle } from '../src/features/forget-host.ts';

test('forget mode follows the known_hosts line, not the device record alone', () => {
  assert.equal(forgetMode('SHA256:a', '192.0.2.10 ssh-ed25519 AAAA'), 'trust');
  assert.equal(forgetMode('SHA256:a', ''), 'record');
  assert.equal(forgetMode('', ''), 'none');
  assert.equal(forgetMode('  ', '  '), 'none');
});

test('mismatch copy asks for a fresh check and record-only copy does not claim revocation', () => {
  assert.equal(fingerprintsDiffer('SHA256:a', 'SHA256:b'), true);
  assert.equal(fingerprintsDiffer('SHA256:a', 'SHA256:a'), false);
  const mismatch = forgetSubtitle({ done: false, taskRunning: false, loading: false, failed: false, recorded: 'SHA256:a', known: 'SHA256:b', hashed: false });
  assert.match(mismatch, /不一致/);
  const record = forgetConfirm({ id: 'ops-log', host: '192.0.2.40', port: 22, recorded: 'SHA256:pL', knownLine: '', knownFingerprint: '' });
  assert.equal(record.title, '仅清除记录');
  assert.equal(record.danger, false);
  assert.match(record.message, /SSH 信任不会改变/);
  assert.equal(forgetFoot('record', true), '这次不会撤销 SSH 信任。');
  const revoke = forgetConfirm({ id: 'edge-b', host: '192.0.2.30', port: 22, recorded: 'SHA256:a', knownLine: '192.0.2.30 ssh-ed25519 AAAA', knownFingerprint: 'SHA256:b' });
  assert.equal(revoke.title, '清除 edge-b 的指纹');
  assert.equal(revoke.detail, '192.0.2.30 ssh-ed25519 AAAA');
  assert.match(revoke.message, /不要习惯性确认/);
  assert.match(revoke.message, /本机私钥不会改动/);
});
