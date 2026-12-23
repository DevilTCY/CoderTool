import type { Device } from '../../bridge.ts';
import { newDhcpDraft, normalizeDhcpDraft, type DhcpSessionDraft } from '../dhcp-draft.ts';

export const categories = [
  { id: 'log', label: '日志收集', role: 'logger', route: '/collect' },
  { id: 'sync', label: '文件同步', role: 'sync', route: '/sync' },
  { id: 'build', label: '编译与发布', role: 'build', route: '/build' },
  { id: 'dhcp', label: 'DHCP 报文模拟', role: 'dhcp', route: '/dhcp' }
] as const;
export type Category = typeof categories[number]['id'];
export type DraftCategory = 'sync' | 'dhcp';
export type SyncDraft = { directory: string; remoteDirectory: string; recursive: boolean; conflict: 'skip' | 'overwrite' | 'rename'; deviceIds: string[] };
export type DhcpDraft = DhcpSessionDraft;
export type DraftPayload = SyncDraft | DhcpDraft;
export type LocalDraft = { id: string; category: DraftCategory; name: string; description: string; updatedAt: string; payload: DraftPayload };
export type Entry = { id: string; category: Category; name: string; filename?: string; origin: 'disk' | 'local'; updatedAt?: string };
export type ExecutionPreferences = {category:'log';range:string;from:string;to:string;picks:Record<string,string[]>}|{category:'build';files:string[];servers:string[];restore:boolean;backup:boolean};
export type RegistryState = { version: 1; drafts: LocalDraft[]; defaults: Partial<Record<Category, string>>; diskIds: Record<string, string>; descriptions: Record<string, string>; logRanges?: Record<string,string>; execution?:Record<string,ExecutionPreferences> };
export const storageKey = 'codertool.ui.v5';
export const emptyRegistry = (): RegistryState => ({ version: 1, drafts: [], defaults: {}, diskIds: {}, descriptions: {} });
export function configCategory(name: string): Category {
  const suffix = name.replace(/\.ya?ml$/i, '').split('.').pop()?.toLowerCase();
  if (suffix === 'sync' || suffix === 'dhcp') return suffix;
  return ['build', 'builder', 'server'].includes(suffix || '') ? 'build' : 'log';
}
export function configName(name: string) { return name.replace(/\.ya?ml$/i, '').replace(/\.(log|logger|sync|build|builder|server|dhcp)$/i, ''); }
export function defaultPayload(category: DraftCategory): DraftPayload {
  return category === 'sync' ? { directory: '', remoteDirectory: '', recursive: true, conflict: 'skip', deviceIds: [] } : newDhcpDraft();
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string';
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every(text) && new Set(v).size === v.length;
// An allowlist is used for both load and export. Unknown credential fields never survive normalization.
export function normalizePayload(category: DraftCategory, value: unknown): DraftPayload {
  if (category === 'dhcp') return normalizeDhcpDraft(value);
  if (!record(value) || !ids(value.deviceIds)) throw Error('设备引用格式无效');
  if (!text(value.directory) || !text(value.remoteDirectory) || typeof value.recursive !== 'boolean' || !['skip', 'overwrite', 'rename'].includes(String(value.conflict))) throw Error('同步草稿格式无效');
  return { directory: value.directory, remoteDirectory: value.remoteDirectory, recursive: value.recursive, conflict: value.conflict as SyncDraft['conflict'], deviceIds: [...value.deviceIds] };
}
export function normalizeRegistry(value: unknown): RegistryState {
  if (!record(value) || (value.version !== 1 && value.version !== 0) || !Array.isArray(value.drafts)) throw Error('本地配置数据损坏或版本不受支持，原始数据尚未改动');
  const next = emptyRegistry();
  const seen = new Set<string>();
  for (const draft of value.drafts) {
    if (!record(draft) || !text(draft.id) || !draft.id.startsWith('local:') || seen.has(draft.id) || !['sync', 'dhcp'].includes(String(draft.category)) || !text(draft.name) || !draft.name.trim() || !text(draft.description) || !text(draft.updatedAt)) throw Error('本地配置实例格式无效，原始数据尚未改动');
    const category = draft.category as DraftCategory, draftName = draft.name;
    if (next.drafts.some(item => item.category === category && item.name.trim().toLocaleLowerCase() === draftName.trim().toLocaleLowerCase())) throw Error('同分类本地配置名称重复');
    seen.add(draft.id);
    next.drafts.push({ id: draft.id, category, name: draft.name, description: draft.description, updatedAt: draft.updatedAt, payload: normalizePayload(category, draft.payload) });
  }
  for (const [field, source] of [['diskIds', value.diskIds], ['descriptions', value.descriptions]] as const) {
    if (source !== undefined && !record(source)) throw Error('本地配置元数据格式无效');
    for (const [key, v] of Object.entries(source || {})) {
      if (!text(v)) throw Error('本地配置元数据格式无效');
      if (field === 'diskIds' && (!/\.ya?ml$/i.test(key) || !v.startsWith('disk:'))) continue;
      if (field === 'descriptions' && !/^(disk|local):/.test(key)) continue;
      Object.defineProperty(next[field], key, { value: v, enumerable: true, configurable: true, writable: true });
    }
  }
  if (value.defaults !== undefined && !record(value.defaults)) throw Error('本地默认配置格式无效');
  for (const category of ['sync', 'build', 'dhcp'] as const) {
    const v = (value.defaults as Record<string, unknown> | undefined)?.[category];
    if (v !== undefined && !text(v)) throw Error('本地默认配置格式无效');
    if (text(v)) next.defaults[category] = v;
  }
  if(record(value.logRanges)){next.logRanges=Object.fromEntries(Object.entries(value.logRanges).filter(([id,range])=>/^(disk|local):/.test(id)&&['不限时间','1 小时','6 小时','24 小时','自定义'].includes(String(range)))) as Record<string,string>;}
  if(value.execution!==undefined){
    if(!record(value.execution))throw Error('本机执行偏好格式无效');
    next.execution={};
    for(const [id,pref]of Object.entries(value.execution)){
      if(!id.startsWith('disk:')||!record(pref))continue;
      if(pref.category==='log'){
        if(!['不限时间','1 小时','6 小时','24 小时','自定义'].includes(String(pref.range))||!text(pref.from)||!text(pref.to)||!record(pref.picks))throw Error('采集执行偏好格式无效');
        if((pref.from&&!Number.isFinite(Date.parse(pref.from)))||(pref.to&&!Number.isFinite(Date.parse(pref.to))))throw Error('采集偏好时间格式无效');
        const picks=Object.fromEntries(Object.entries(pref.picks).map(([alias,types])=>{if(!ids(types))throw Error('采集勾选项格式无效');return [alias,[...types]];}));
        next.execution[id]={category:'log',range:pref.range as string,from:pref.from,to:pref.to,picks};
      }else if(pref.category==='build'){
        if(!ids(pref.files)||!ids(pref.servers)||typeof pref.restore!=='boolean'||typeof pref.backup!=='boolean')throw Error('编译执行偏好格式无效');
        next.execution[id]={category:'build',files:[...pref.files],servers:[...pref.servers],restore:pref.restore,backup:pref.backup};
      }
    }
  }
  return next;
}
export function readRegistry(storage: Pick<Storage, 'getItem'>): { state: RegistryState; error: string } {
  try { const raw = storage.getItem(storageKey); return { state: raw ? normalizeRegistry(JSON.parse(raw)) : emptyRegistry(), error: '' }; }
  catch (error) { return { state: emptyRegistry(), error: error instanceof Error ? error.message : String(error) }; }
}
export function writeRegistry(storage: Pick<Storage, 'setItem'>, state: RegistryState) {
  const clean = normalizeRegistry(state);
  storage.setItem(storageKey, JSON.stringify(clean));
  return clean;
}
export function missingDevices(deviceIds: string[], devices: Device[]) { return deviceIds.filter(id => !devices.some(device => device.id === id)); }
export function profileDevices(profile: Record<string, unknown>): string[] {
  const builder = (record(profile.builder) ? profile.builder : profile);
  const server = (record(profile.server) ? profile.server : profile);
  const result = typeof builder.device === 'string' && builder.device ? [builder.device] : [];
  if (Array.isArray(server.nodes)) for (const node of server.nodes) if (record(node) && typeof node.device === 'string' && node.device) result.push(node.device);
  return [...new Set(result)];
}
export function resolveSelection(category: Category, explicit: Partial<Record<Category, string>>, defaults: Partial<Record<Category, string>>) {
  return explicit[category] !== undefined ? explicit[category]! : defaults[category] || '';
}
