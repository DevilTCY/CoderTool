import type { Event, Task } from '../bridge';

// Weights follow the banners in a real `make build` log, not the line count.
// Swagger "Generating" lines arrive in a burst and must not finish the bar.
// Compile fills 4–88. Publish, or the final success event, fills the rest.
const COMPILE_BASE = 4;
const COMPILE_SPAN = 0.84;

export type BuildFileProgress = {
  percent: number;
  label: string;
  done: boolean;
  failed: boolean;
  configHits: number;
  wireHits: number;
  genHits: number;
};

export type BuildProgress = {
  taskId: string;
  started: boolean;
  percent: number;
  label: string;
  prep: number;
  files: Record<string, BuildFileProgress>;
  publishStarted: number;
  publishDone: number;
  terminal: '' | 'succeeded' | 'failed' | 'cancelled';
  outcome: string;
};

export function emptyBuildProgress(): BuildProgress {
  return {
    taskId: '',
    started: false,
    percent: 0,
    label: '等待编译日志',
    prep: 0,
    files: {},
    publishStarted: 0,
    publishDone: 0,
    terminal: '',
    outcome: ''
  };
}

export function freshBuildProgress(taskId: string): BuildProgress {
  return { ...emptyBuildProgress(), taskId, started: true };
}

// Match by task id: the task kind is a UI label and changes with the build mode.
export function showBuildProgress(progress: BuildProgress, tasks: Task[]) {
  const active = tasks.find(task => task.status === 'running');
  return progress.started && tasks.at(-1)?.id === progress.taskId && (!active || active.id === progress.taskId);
}

// A new compile keeps only that task's lines, then draws the bar from zero.
export function openBuildSession(events: Event[], taskId: string): { events: Event[]; progress: BuildProgress } {
  const kept = events.filter(event => event.taskId === taskId);
  return { events: kept, progress: kept.reduce(reduceBuildProgress, freshBuildProgress(taskId)) };
}

function emptyFile(): BuildFileProgress {
  return { percent: 0, label: '等待编译', done: false, failed: false, configHits: 0, wireHits: 0, genHits: 0 };
}

export function stripBuildAnsi(text: string) {
  return text.replace(/(?:\u001b\[[0-9;]*m|\\033\[[0-9;]*m)/g, '').trim();
}

function raise(file: BuildFileProgress, percent: number, label: string) {
  if (percent > file.percent) {
    file.percent = percent;
    file.label = label;
  }
}

function advanceFile(file: BuildFileProgress, text: string): BuildFileProgress {
  const next = { ...file };
  if (/编译失败/.test(text)) {
    next.failed = true;
    next.done = true;
    next.label = '编译失败';
    return next;
  }
  if (/跳过编译，使用已有产物/.test(text)) {
    next.done = true;
    next.failed = false;
    next.percent = 100;
    next.label = '使用已有产物';
    return next;
  }
  if (/编译成功|编译完成/.test(text)) {
    next.done = true;
    next.failed = false;
    next.percent = 100;
    next.label = '编译完成';
    return next;
  }
  if (/Packed \d+ file/.test(text)) { raise(next, 97, '压缩完成'); return next; }
  if (/Ultimate Packer|UPX /.test(text)) { raise(next, 93, '压缩产物'); return next; }
  if (/模块注入已完成|interface mock|wire exec/.test(text)) { raise(next, 88, '模块注入'); return next; }
  if (/文档已生成|create swagger\.(json|yaml)|create docs\.go/.test(text)) { raise(next, 82, '文档已生成'); return next; }
  if (/^Generating |^Skipping '/.test(text)) {
    next.genHits += 1;
    raise(next, Math.min(78, 68 + next.genHits * 0.15), '生成文档模型');
    return next;
  }
  if (/Generate general API Info/.test(text)) { raise(next, 66, '扫描接口目录'); return next; }
  if (/Generate swagger docs/.test(text)) { raise(next, 62, '生成接口文档'); return next; }
  if (/代码格式化已完成|formatting code/.test(text)) { raise(next, 58, '格式化代码'); return next; }
  if (/代码依赖已生成|^wire:/.test(text)) {
    next.wireHits += 1;
    raise(next, Math.min(54, 46 + (next.wireHits - 1)), '生成代码依赖');
    return next;
  }
  if (/配置代码已生成/.test(text)) {
    next.configHits += 1;
    raise(next, Math.min(42, 28 + (next.configHits - 1) * 2), '生成配置代码');
    return next;
  }
  if (/复制配置已完成/.test(text)) { raise(next, 22, '复制配置'); return next; }
  if (/测试隔离检查通过/.test(text)) { raise(next, 14, '检查测试隔离'); return next; }
  if (/编译目录/.test(text)) { raise(next, 10, '进入编译目录'); return next; }
  if (/开始编译/.test(text)) { raise(next, 6, '开始编译'); return next; }
  return next;
}

function paint(state: BuildProgress): BuildProgress {
  const files = Object.values(state.files);
  const avg = files.length ? files.reduce((sum, file) => sum + file.percent, 0) / files.length : 0;
  let percent = files.length ? COMPILE_BASE + avg * COMPILE_SPAN : state.prep;
  percent = Math.min(88, percent);
  if (state.publishStarted > 0) {
    const ratio = Math.min(1, state.publishDone / state.publishStarted);
    percent += (99 - percent) * ratio;
  }
  if (state.terminal === 'succeeded') percent = 100;
  if (state.terminal === 'failed' || state.terminal === 'cancelled') percent = Math.min(percent, 99);
  percent = Math.max(state.percent, Math.round(Math.min(100, percent)));

  const pending = Object.entries(state.files).filter(([, file]) => !file.done).sort((a, b) => a[1].percent - b[1].percent);
  const failed = Object.entries(state.files).filter(([, file]) => file.failed);
  let label = '等待编译日志';
  if (state.terminal === 'succeeded') label = state.outcome || '编译发布完成';
  else if (state.terminal === 'cancelled') label = '任务已取消';
  else if (state.terminal === 'failed') label = failed.length ? `${failed[0][0]} 编译失败` : '任务失败';
  else if (state.publishStarted > state.publishDone) label = `正在发布 ${state.publishDone}/${state.publishStarted}`;
  else if (pending.length) label = `${pending[0][0]} · ${pending[0][1].label}`;
  else if (failed.length) label = `${failed[0][0]} 编译失败`;
  else if (state.publishStarted > 0) label = '发布完成';
  else if (files.length) label = '等待发布';
  else if (state.prep >= 4) label = '准备执行';
  else if (state.prep >= 2) label = '连接编译服务器';
  return { ...state, percent, label };
}

export function reduceBuildProgress(state: BuildProgress, event: Event): BuildProgress {
  if (event.type === 'log.terminal') {
    if (state.taskId && event.taskId && event.taskId !== state.taskId) return state;
    const status = String(event.payload.status || '');
    if (status !== 'succeeded' && status !== 'failed' && status !== 'cancelled') return state;
    const outcome = String(event.payload.message || '');
    return paint({ ...state, terminal: status, outcome: status === 'succeeded' && outcome ? outcome : state.outcome });
  }
  if (event.type !== 'log.progress' || event.payload.phase !== 'build') return state;
  if (state.taskId && event.taskId && event.taskId !== state.taskId) state = emptyBuildProgress();

  const text = stripBuildAnsi(String(event.payload.message || ''));
  const next: BuildProgress = {
    ...state,
    taskId: String(event.taskId || state.taskId),
    started: true,
    prep: state.prep,
    files: state.files,
    publishStarted: state.publishStarted,
    publishDone: state.publishDone
  };
  if (/连接编译服务器/.test(text) && !/失败/.test(text)) next.prep = Math.max(next.prep, 2);
  if (/不拉取分支|拉取分支|强制回滚本地修改|不编译/.test(text)) next.prep = Math.max(next.prep, 4);
  const taskDone = !String(event.payload.file || '') && (text === '编译发布完成' || text === '发布完成' || text === '编译完成');
  if (taskDone) return paint({ ...next, terminal: next.terminal === 'failed' ? 'failed' : 'succeeded', outcome: text });
  if (/发布阶段/.test(text)) next.publishStarted += 1;
  if (/已发布到|发布文件已在目标路径/.test(text)) next.publishDone += 1;

  const name = String(event.payload.file || '');
  if (name) next.files = { ...next.files, [name]: advanceFile(next.files[name] || emptyFile(), text) };
  return paint(next);
}
