import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandBlanks, commandDraftError, commandFillError, commandsFromFiles, filesFromCommands, fillCommandBlanks } from '../src/features/compile-command.ts';

test('compile command blanks keep the first occurrence of each name', () => {
  assert.deepEqual(commandBlanks('make VERSION={{版本}} OUT={{版本}}').names, ['版本']);
  assert.equal(commandBlanks('make {{ }}').error, '编译命令包含无效空位');
  assert.deepEqual(commandBlanks('make build').names, []);
});

test('one command keeps the old file shape and several outputs share that command', () => {
  const legacy = commandsFromFiles([{ name: 'dhcp', path: 'app/interface/dhcp', command: 'make build' }]);
  assert.equal(legacy[0].outputs.length, 1);
  assert.deepEqual(filesFromCommands(legacy), [{ name: 'dhcp', path: 'app/interface/dhcp', workDir: '', command: 'make build' }]);
  const shared = commandsFromFiles([{ command: 'make build', workDir: 'app/interface/dhcp', outputs: [{ name: 'dhcp', path: 'app/interface/dhcp' }, { name: 'dhcp-worker', path: 'app/interface/dhcp-worker' }] }]);
  assert.equal(filesFromCommands(shared)[0].outputs?.length, 2);
  assert.equal(commandDraftError(shared[0], []), '');
  assert.match(commandDraftError({ ...shared[0], outputs: [...shared[0].outputs, { name: 'dhcp', path: 'x' }] }, []), /重复/);
});

test('filling blanks replaces every copy and rejects an empty value', () => {
  const command = 'make VERSION={{版本}} && echo {{版本}}';
  assert.equal(fillCommandBlanks(command, { 版本: '1.2' }), 'make VERSION=1.2 && echo 1.2');
  assert.equal(commandFillError(command, { 版本: '  ' }), '请填写空位 版本');
  assert.equal(commandFillError(command, { 版本: '1{{2}}' }), '空位 版本 的内容不能再包含 {{ 或 }}');
  assert.equal(commandFillError(command, { 版本: '1.2' }), '');
});
