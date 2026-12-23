import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { emptyBuildProgress, freshBuildProgress, openBuildSession, reduceBuildProgress, showBuildProgress, stripBuildAnsi, type BuildProgress } from '../src/features/build-progress.ts';
import type { Event } from '../src/bridge.ts';

function event(partial: Partial<Event> & { message: string; file?: string; kind?: string }): Event {
  return {
    eventId: partial.eventId || 1,
    taskId: partial.taskId || 'build-1',
    type: partial.type || 'log.progress',
    timestamp: '',
    payload: { phase: 'build', kind: partial.kind || 'info', file: partial.file || '', message: partial.message, ...(partial.payload || {}) }
  };
}

function apply(messages: Array<Partial<Event> & { message: string; file?: string; kind?: string }>, start = emptyBuildProgress()): BuildProgress {
  return messages.reduce((state, item, index) => reduceBuildProgress(state, event({ ...item, eventId: index + 1 })), start);
}

test('ansi wrappers do not hide the success banner', () => {
  assert.equal(stripBuildAnsi('\\033[32m >> 编译成功 \\033[0m'), '>> 编译成功');
  const done = apply([{ file: 'dhcp', message: '\\033[32m >> 编译成功 \\033[0m' }]);
  assert.equal(done.files.dhcp.percent, 100);
  assert.equal(done.files.dhcp.label, '编译完成');
});

test('swagger model lines creep and then stop before the doc banner', () => {
  const lines = ['Generate swagger docs....', 'Generate general API Info, search dir:/root/ipam'];
  for (let i = 0; i < 400; i++) lines.push(`Generating request.Item${i}`);
  const state = apply(lines.map(message => ({ file: 'dhcp', message })));
  assert.equal(state.files.dhcp.percent, 78);
  assert.equal(state.files.dhcp.label, '生成文档模型');
  const documented = reduceBuildProgress(state, event({ file: 'dhcp', message: '\\033[32m >> dhcp文档已生成 \\033[0m' }));
  assert.equal(documented.files.dhcp.percent, 82);
});

test('a swallowed make error does not move the bar backwards or finish the file', () => {
  const state = apply([
    { file: 'dhcp', message: '测试隔离检查通过：41 个测试专用辅助/适配文件；未执行业务测试。' },
    { file: 'dhcp', message: 'generate: open /root/ipam/api/constant/enum/ipaddressonlinestatus_string.go: no such file or directory' },
    { file: 'dhcp', message: 'make[2]: *** [common-gen] Error 1' }
  ]);
  assert.equal(state.files.dhcp.percent, 14);
  assert.equal(state.files.dhcp.done, false);
});

test('parallel files share one bar and a later publish slice stays below 100 until the task ends', () => {
  let state = apply([
    { message: '连接编译服务器 10.0.0.8' },
    { message: '不拉取分支，直接编译' },
    { file: 'dhcp', message: '开始编译，命令 rm -rf build && make build' },
    { file: 'ipplus', message: '开始编译，命令 rm -rf build && make build' },
    { file: 'dhcp', message: '\\033[32m >> 编译成功 \\033[0m' }
  ]);
  assert.equal(state.label, 'ipplus · 开始编译');
  assert.ok(state.percent < 50);
  state = apply([{ file: 'ipplus', message: '\\033[32m >> 编译成功 \\033[0m' }], state);
  assert.equal(state.percent, 88);
  state = apply([{ file: 'dhcp', message: '发布阶段 master' }], state);
  assert.equal(state.label, '正在发布 0/1');
  state = apply([{ file: 'dhcp', message: '已发布到 /opt/dhcp' }], state);
  assert.equal(state.label, '发布完成');
  assert.equal(state.percent, 99);
  state = reduceBuildProgress(state, event({ type: 'log.terminal', payload: { status: 'succeeded', message: '编译发布完成' } }));
  assert.equal(state.percent, 100);
  assert.equal(state.label, '编译发布完成');
});

test('a new compile drops local history and draws the bar from zero', () => {
  const history = [
    event({ taskId: 'build-old', file: 'dhcp', message: '编译失败: exit status 2', kind: 'error' }),
    event({ taskId: 'build-old', type: 'log.terminal', message: '编译发布完成', payload: { status: 'succeeded' } })
  ];
  const done = history.reduce(reduceBuildProgress, emptyBuildProgress());
  assert.equal(done.percent, 100);
  const opened = openBuildSession([...history, event({ taskId: 'build-new', message: '连接编译服务器 10.0.0.8' })], 'build-new');
  assert.deepEqual(opened.events.map(item => item.taskId), ['build-new']);
  assert.equal(opened.progress.taskId, 'build-new');
  assert.equal(opened.progress.started, true);
  assert.equal(opened.progress.terminal, '');
  assert.equal(opened.progress.percent, 2);
  const empty = openBuildSession(history, 'build-next');
  assert.equal(empty.events.length, 0);
  assert.equal(empty.progress.percent, 0);
  assert.equal(empty.progress.label, '等待编译日志');
});

test('publish-only skips compile and finishes on the publish result', () => {
  let state = apply([
    { message: '连接编译服务器 10.0.0.8' },
    { message: '仅发布，不编译，使用编译机上已有产物' },
    { file: 'dhcp', message: '跳过编译，使用已有产物' }
  ]);
  assert.equal(state.files.dhcp.label, '使用已有产物');
  assert.equal(state.files.dhcp.percent, 100);
  assert.equal(state.percent, 88);
  state = apply([{ file: 'dhcp', message: '已发布到 /opt/dhcp' }, { message: '发布完成' }], state);
  assert.equal(state.terminal, 'succeeded');
  assert.equal(state.label, '发布完成');
  assert.equal(state.percent, 100);
});

test('compile failure freezes the bar below 100', () => {
  const state = apply([
    { file: 'probe-interface', message: 'Packed 1 file.' },
    { file: 'probe-interface', message: '编译失败: exit status 2', kind: 'error' },
    { type: 'log.terminal', message: '编译 probe-interface 失败', payload: { status: 'failed' } }
  ]);
  assert.equal(state.files['probe-interface'].percent, 97);
  assert.equal(state.terminal, 'failed');
  assert.ok(state.percent < 100);
  assert.match(state.label, /probe-interface/);
});

test('the saved build logs stay monotonic and only files with 编译成功 reach 100', () => {
  const dir = '/mnt/e/GoProject/CoderTool/desktop/build/bin/build-logs';
  const names = readdirSync(dir).filter(name => name.endsWith('.log')).sort();
  assert.ok(names.length >= 4);
  let state = emptyBuildProgress();
  let previous = 0;
  for (const name of names) {
    const file = name.replace(/-\d{8}-\d{6}\.\d+\.log$/, '');
    const lines = readFileSync(join(dir, name), 'utf8').split(/\r?\n/).filter(Boolean);
    for (const message of lines) {
      state = reduceBuildProgress(state, event({ file, message, eventId: previous + 1 }));
      assert.ok(state.percent >= previous, `${file} moved ${previous} -> ${state.percent}`);
      previous = state.percent;
    }
  }
  assert.equal(state.files.dhcp.percent, 100);
  assert.equal(state.files['dhcp-worker'].percent, 100);
  assert.equal(state.files.ipplus.percent, 100);
  assert.equal(state.files['probe-interface'].percent, 97);
  assert.equal(state.files['probe-interface'].label, '压缩完成');
  assert.ok(state.percent < 100);
  assert.match(state.label, /probe-interface/);
});

test('the bar follows the running build task whatever the mode label says', () => {
  const task = (id: string, kind: string, status = 'running') => ({ id, kind, status, started: '', message: '' });
  const progress = freshBuildProgress('b1');
  for (const kind of ['编译并发布', '仅编译', '仅发布']) assert.equal(showBuildProgress(progress, [task('b1', kind)]), true, kind);
  assert.equal(showBuildProgress(progress, [task('b1', '编译并发布', 'succeeded')]), true, 'finished build keeps its bar');
  assert.equal(showBuildProgress(progress, [task('b1', '编译并发布', 'succeeded'), task('l1', '日志采集')]), false, 'a later log task hides it');
  assert.equal(showBuildProgress(emptyBuildProgress(), [task('b1', '编译并发布')]), false);
});
