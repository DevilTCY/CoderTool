import { taskTarget } from './tasks.ts';
import type { Device, Task, View } from '../bridge.ts';

export type SearchTarget = { kind: 'device' | 'config' | 'task' | 'api'; id: string };
export type SearchResult = {
  key: string;
  group: '功能' | '设备' | '配置' | '本次会话任务' | 'API 接口文档' | 'API 接口';
  label: string;
  detail: string;
  route: string;
  target?: SearchTarget;
};

export type ApiSearchItem = {id:string;label:string;detail:string};

// Only index data already returned by the host. Searching never opens a file or runs a task.
export function searchKnownData(query: string, pages: readonly { label: string; route: string }[], devices: Device[], files: View['files'], tasks: Task[], drafts: { id: string; name: string }[] = [], api:ApiSearchItem[]=[]): SearchResult[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const results: SearchResult[] = [
    ...pages.map(page => ({ key: `page:${page.route}`, group: '功能' as const, label: page.label, detail: page.route, route: page.route })),
    ...devices.map(device => ({ key: `device:${device.id}`, group: '设备' as const, label: device.id, detail: `${device.host}:${device.port} · ${device.user}`, route: '/devices', target: { kind: 'device' as const, id: device.id } })),
    ...files.map(file => ({ key: `config:${file.name}`, group: '配置' as const, label: file.name, detail: file.isDefault ? '磁盘文件 · 默认' : '磁盘文件', route: '/configs', target: { kind: 'config' as const, id: file.name } })),
    ...drafts.map(draft => ({ key: draft.id, group: '配置' as const, label: draft.name, detail: '本地草稿 · 未写入 YAML', route: '/configs', target: { kind: 'config' as const, id: draft.id } })),
    ...tasks.map(task => ({ key: `task:${task.id}`, group: '本次会话任务' as const, label: task.kind, detail: `${task.id} · ${task.status} · ${task.message} · ${taskTarget(task)}`, route: '/tasks', target: { kind: 'task' as const, id: task.id } })),
    ...api.map(item=>({key:`api:${item.id}`,group:(item.id.includes('|')?'API 接口':'API 接口文档') as 'API 接口'|'API 接口文档',label:item.label,detail:item.detail,route:'/api',target:{kind:'api' as const,id:item.id}})),
  ];
  return results.filter(result => `${result.label} ${result.detail}`.toLocaleLowerCase().includes(needle));
}
