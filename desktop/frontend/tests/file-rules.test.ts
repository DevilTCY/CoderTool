import assert from 'node:assert/strict';
import test from 'node:test';
import { applyFileRule, defaultFileRules, fileRuleFromLog, fileRuleMatchesLog, loadFileRules, logFromFileRule, missingBuiltinRules, parseFileRules, storeFileRules, upsertFileRule, type FileRule } from '../src/features/file-rules.ts';

test('a fresh install offers the three builtin file rules and does not invent a directory', () => {
  const rules = defaultFileRules();
  assert.deepEqual(rules.map(rule => rule.type), ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker']);
  assert.deepEqual(rules[0].patterns, ['*.log', '*.log.[0-9]', '*.log.*.gz']);
  assert.equal('directory' in rules[0], false);
});

test('missing storage uses the builtin rules, and an explicit empty list stays empty', () => {
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
  };
  assert.equal(loadFileRules(storage).length, 3);
  storeFileRules(storage, []);
  assert.deepEqual(loadFileRules(storage), []);
  storeFileRules(storage, [{ id: 'nginx', type: 'nginx', patterns: ['access.log'], timestampRegex: '', timestampLayout: '', localName: '{alias}-{name}' }]);
  assert.equal(loadFileRules(storage)[0].type, 'nginx');
});

test('corrupt storage falls back to the builtin rules', () => {
  assert.equal(parseFileRules('{').length, 3);
  assert.equal(parseFileRules('{"type":"nginx"}').length, 3);
});

test('saving a file rule rejects an empty type and a path-like pattern', () => {
  const rules: FileRule[] = [];
  const blank: FileRule = { id: 'new', type: '  ', patterns: ['*.log'], timestampRegex: '', timestampLayout: '', localName: '' };
  assert.equal(upsertFileRule(rules, blank).error, '请填写类型名称');
  const bad = upsertFileRule(rules, { ...blank, type: 'nginx', patterns: ['a/b.log'] });
  assert.equal(bad.error, '匹配规则无效：a/b.log');
  assert.deepEqual(bad.rules, []);
});

test('the same type replaces the existing public rule instead of adding a second copy', () => {
  const first = upsertFileRule([], { id: 'a', type: 'nginx', patterns: ['*.log'], timestampRegex: '', timestampLayout: '', localName: '' });
  const second = upsertFileRule(first.rules, { id: 'b', type: 'nginx', patterns: ['access.log'], timestampRegex: 'ts', timestampLayout: '2006', localName: '{name}' });
  assert.equal(second.rules.length, 1);
  assert.deepEqual(second.rules[0].patterns, ['access.log']);
  assert.equal(second.rules[0].timestampRegex, 'ts');
});

test('applying a public rule keeps the device directory and fills only the file spec', () => {
  const rule: FileRule = { id: 'audit', type: 'audit', patterns: ['audit.log'], timestampRegex: '(?P<ts>.*)', timestampLayout: '2006-01-02', localName: '{alias}-{name}' };
  const created = logFromFileRule(rule, '/var/log/audit');
  assert.equal(created.directory, '/var/log/audit');
  assert.deepEqual(created.patterns, ['audit.log']);
  assert.equal(created.localName, '{alias}-{name}');
  const patch = applyFileRule(rule);
  assert.equal('directory' in patch, false);
  assert.deepEqual(patch.patterns, ['audit.log']);
  assert.equal(fileRuleMatchesLog(rule, { ...created, ...patch, directory: '/data/kept' }), true);
});

test('a node log can be stored as a public rule without its directory', () => {
  const saved = fileRuleFromLog({ type: 'audit', directory: '/var/log/audit', patterns: [' *.log ', ''], timestampRegex: 'ts', timestampLayout: '', localName: '{alias}-{type}-{name}' });
  assert.equal(typeof saved, 'object');
  if (typeof saved === 'string') return;
  assert.equal('directory' in saved, false);
  assert.deepEqual(saved.patterns, ['*.log']);
  assert.equal(fileRuleFromLog({ type: '', directory: '/var/log', patterns: ['*.log'], timestampRegex: '', timestampLayout: '' }), '请先填写类型名称');
});

test('builtin rules that were removed can be listed for restore', () => {
  const custom: FileRule = { id: 'nginx', type: 'nginx', patterns: ['*.log'], timestampRegex: '', timestampLayout: '', localName: '' };
  assert.deepEqual(missingBuiltinRules([custom]).map(rule => rule.type), ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker']);
  assert.deepEqual(missingBuiltinRules(defaultFileRules()), []);
});
