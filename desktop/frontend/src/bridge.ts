export type NodeConfig = {
  alias: string;
  host: string;
  port: number;
  user: string;
  timezone: string;
  device?: string;
  remoteLogDir?: string;
  bootstrapPasswordEnv?: string;
  logs: LogSource[];
};
export type LogSource = {
  type: string;
  directory: string;
  patterns: string[];
  timestampRegex: string;
  timestampLayout: string;
  localName?: string;
};
export type Config = {
  outputDir?: string;
  remoteLogDir: string;
  nodes: NodeConfig[];
};
export type View = {
  name: string;
  path: string;
  execDir: string;
  defaultName: string;
  files: {
    name: string;
    isDefault: boolean;
    active: boolean;
  }[];
  config: Config;
  outputPaths: string[];
  error?: string;
};
export type Device = {
  id: string;
  host: string;
  port: number;
  user: string;
  fingerprint?: string;
};
export type Status = {
  alias: string;
  state: string;
  message: string;
  fingerprint?: string;
};
export type Event = {
  eventId: number;
  taskId: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
};
export type Ready = {
  view: View;
  execDir: string;
  sshDataDir: string;
  capabilities: {
    features: Record<string, boolean>;
    backendVersion: string;
  };
};
export type Task = {
  id: string;
  kind: string;
  status: string;
  started: string;
  ended?: string;
  message: string;
};
export type LocalFile = {
  name: string;
  path: string;
  size: number;
  modified: string;
};
type Host = {
  PreviewDirectory(path: string, recursive: boolean): Promise<LocalFile[]>;
  SetUnsaved?(value: boolean): Promise<void>;
  Bootstrap(): Promise<string>;
  Call(raw: string): Promise<string>;
  PollEvents(): Promise<string>;
  ChooseDirectory(): Promise<string>;
  ChooseConfig(): Promise<string>;
};
declare global {
  interface Window {
    go?: {
      main: {
        Desktop: Host;
      };
    };
  }
}
function host(): Host {
  const h = window.go?.main.Desktop;
  if (!h) throw Error('桌面后端尚未连接。请使用 logsTool 桌面程序启动。');
  return h;
}
export function unwrap<T>(raw: string): T {
  const res = JSON.parse(raw);
  if (!res.ok) throw Error(res.error?.message || '后端调用失败');
  return res.data as T;
}
export async function call<T = unknown>(method: string, params: unknown = {}): Promise<T> {
  return unwrap<T>(await host().Call(JSON.stringify({
    requestId: crypto.randomUUID(),
    method,
    params
  })));
}
let boot: Promise<Ready> | undefined;
export function bootstrap(retry = false) {
  if (retry) boot = undefined;
  return boot ??= host().Bootstrap().then(unwrap<Ready>);
}
export async function poll(): Promise<Event[]> {
  const batch: { events: Event[] | null } = JSON.parse(await host().PollEvents());
  if (batch.events === null) return [];
  if (!Array.isArray(batch.events)) throw Error('后端事件格式无效');
  return batch.events;
}
export function chooseDirectory() {
  return host().ChooseDirectory();
}
export function chooseConfig() {
  return host().ChooseConfig();
}
export function timeValue(raw: string) {
  if (!raw) return '';
  const date = new Date(raw);
  if (!Number.isFinite(date.valueOf())) throw Error('时间格式无效');
  return date.toISOString();
}
export function validateRange(start: string, end: string) {
  if (start && end && new Date(start) > new Date(end)) throw Error('开始时间不能晚于结束时间');
}
export function reduceTask(tasks: Task[], event: Event): Task[] {
  if (event.type !== 'log.terminal') return tasks;
  return tasks.map(t => t.id === event.taskId ? {
    ...t,
    status: String(event.payload.status || 'failed'),
    ended: event.timestamp || new Date().toISOString(),
    message: String(event.payload.message || '')
  } : t);
}
export function markUnsaved(value: boolean) {
  void window.go?.main.Desktop.SetUnsaved?.(value);
}
export function previewDirectory(path: string, recursive: boolean) {
  return host().PreviewDirectory(path, recursive);
}
