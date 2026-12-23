import type { Device } from '../../bridge.ts';
export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type ApiMethod = typeof methods[number];
export type ApiParam = { id: string; name: string; value: string; enabled: boolean; sensitive?: boolean; required?: boolean; schemaText?: string };
export type ApiEndpoint = {
  id: string; documentId: string; name: string; tag: string; method: ApiMethod; path: string; summary: string; description: string;
  headers: ApiParam[]; query: ApiParam[]; pathParams: ApiParam[]; requestBody: { contentType: string; text: string };
  authType: 'none' | 'basic' | 'bearer' | 'api-key'; expectedStatuses: number[]; includeInBatch: boolean; isPrerequisite: boolean; prerequisiteOrder: number; dependsOnIds: string[];
  responseExtract?: string; targetOverride?: { deviceId: string; port: number }; skipTlsVerification: boolean;
};
export type ApiDocument = {
  id: string; name: string; description: string; origin: 'manual' | 'openapi2' | 'openapi3'; importedAt?: string;
  basePath: string; defaultDeviceId: string; defaultHttpsPort: number; endpoints: ApiEndpoint[];
  stopOnPrerequisiteFailure: boolean; schemaNotes: string; diagnostics: string[];
};
export type ApiState = { version: 1; documents: ApiDocument[] };
export type PlanError = { message: string; endpointId?: string };
export type ApiRunPlan = { documentId: string; documentName: string; deviceId: string; port: number; basePath: string; createdAt: string; stopOnPrerequisiteFailure: boolean; steps: { endpointId: string; name: string; method: ApiMethod; path: string; deviceId: string; port: number; phase: 'prerequisite' | 'normal'; ordinal: number; addedAsDependency: boolean }[] };
export const apiStorageKey = 'codertool.api.v1';
export const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string';
const bool = (value: unknown): value is boolean => typeof value === 'boolean';
export function uid() { return crypto.randomUUID(); }
export function newDocument(name = '未命名集合'): ApiDocument { return { id: uid(), name, description: '', origin: 'manual', basePath: '', defaultDeviceId: '', defaultHttpsPort: 443, endpoints: [], stopOnPrerequisiteFailure: true, schemaNotes: '', diagnostics: [] }; }
export function newEndpoint(documentId: string): ApiEndpoint { return { id: uid(), documentId, name: '新接口', tag: '未分组', method: 'GET', path: '/', summary: '', description: '', headers: [], query: [], pathParams: [], requestBody: { contentType: 'application/json', text: '' }, authType: 'none', expectedStatuses: [200], includeInBatch: true, isPrerequisite: false, prerequisiteOrder: 10, dependsOnIds: [], skipTlsVerification: false }; }
export const sensitiveName = (name: string) => /auth|bearer|cookie|password|passwd|token|secret|credential|api[-_]?key|private[-_]?key/i.test(name);
export function redactJson(value: unknown, depth = 0): unknown {
  if (depth > 30) return '[内容过深，未保存]';
  if (Array.isArray(value)) return value.map(item => redactJson(item, depth + 1));
  if (!object(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitiveName(key) ? '[敏感值仅会话使用]' : redactJson(item, depth + 1)]));
}
export function safeEndpoint(endpoint: ApiEndpoint): ApiEndpoint {
  const cleanParams = (params: ApiParam[]) => params.map(param => param.sensitive || sensitiveName(param.name) ? { ...param, value: '', schemaText: '' } : { ...param });
  let text = '';
  if (endpoint.requestBody.text && /json/i.test(endpoint.requestBody.contentType)) {
    try { text = JSON.stringify(redactJson(JSON.parse(endpoint.requestBody.text)), null, 2); } catch { /* Invalid JSON remains in the editor, never in storage/export. */ }
  }
  return { ...endpoint, headers: cleanParams(endpoint.headers), query: cleanParams(endpoint.query), pathParams: cleanParams(endpoint.pathParams), requestBody: { contentType: endpoint.requestBody.contentType, text } };
}
function params(value: unknown): ApiParam[] {
  if (!Array.isArray(value)) throw Error('API 参数列表格式无效');
  const seen = new Set<string>();
  return value.map(param => {
    if (!object(param) || !string(param.id) || !param.id.trim() || seen.has(param.id) || !string(param.name) || !string(param.value) || !bool(param.enabled)) throw Error('API 参数格式无效或 ID 重复');
    seen.add(param.id);
    return { id: param.id, name: param.name, value: param.value, enabled: param.enabled, sensitive: param.sensitive === true, required: param.required === true, ...(string(param.schemaText) ? { schemaText: param.schemaText } : {}) };
  });
}
export function normalizeApiState(value: unknown): ApiState {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.documents)) throw Error('API 本地文档损坏或版本不受支持，原始数据未改动');
  const docIds = new Set<string>(), endpointIds = new Set<string>();
  const documents: ApiDocument[] = value.documents.map(doc => {
    if (!object(doc) || !string(doc.id) || !doc.id.trim() || docIds.has(doc.id) || !string(doc.name) || !string(doc.description) || !['manual', 'openapi2', 'openapi3'].includes(String(doc.origin)) || !Array.isArray(doc.endpoints) || !string(doc.basePath) || !string(doc.defaultDeviceId) || typeof doc.defaultHttpsPort !== 'number' || !validPort(doc.defaultHttpsPort)) throw Error('API 集合格式无效');
    docIds.add(doc.id);
    const endpoints = doc.endpoints.map(item => {
      if (!object(item) || !string(item.id) || !item.id.trim() || endpointIds.has(item.id) || item.documentId !== doc.id || !methods.includes(item.method as ApiMethod) || !['name', 'tag', 'path', 'summary', 'description'].every(key => string(item[key])) || !object(item.requestBody) || !string(item.requestBody.contentType) || !string(item.requestBody.text) || !['none', 'basic', 'bearer', 'api-key'].includes(String(item.authType)) || !Array.isArray(item.expectedStatuses) || !item.expectedStatuses.every(status => typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) || !bool(item.includeInBatch) || !bool(item.isPrerequisite) || !Number.isInteger(item.prerequisiteOrder) || !Array.isArray(item.dependsOnIds) || !item.dependsOnIds.every(string)) throw Error('API 接口格式无效');
      endpointIds.add(item.id);
      let targetOverride: ApiEndpoint['targetOverride'];
      if (item.targetOverride !== undefined) { if (!object(item.targetOverride) || !string(item.targetOverride.deviceId) || typeof item.targetOverride.port !== 'number' || !validPort(item.targetOverride.port)) throw Error('API 接口目标格式无效'); targetOverride = { deviceId: item.targetOverride.deviceId, port: item.targetOverride.port }; }
      return safeEndpoint({ id: item.id, documentId: doc.id as string, name: item.name as string, tag: item.tag as string, method: item.method as ApiMethod, path: item.path as string, summary: item.summary as string, description: item.description as string, headers: params(item.headers), query: params(item.query), pathParams: params(item.pathParams), requestBody: { contentType: item.requestBody.contentType, text: item.requestBody.text }, authType: item.authType as ApiEndpoint['authType'], expectedStatuses: item.expectedStatuses as number[], includeInBatch: item.includeInBatch, isPrerequisite: item.isPrerequisite, prerequisiteOrder: item.prerequisiteOrder as number, dependsOnIds: [...new Set(item.dependsOnIds as string[])], responseExtract:string(item.responseExtract)?item.responseExtract:'',skipTlsVerification: item.skipTlsVerification === true, ...(targetOverride ? { targetOverride } : {}) });
    });
    return { id: doc.id, name: doc.name, description: doc.description, origin: doc.origin as ApiDocument['origin'], basePath: doc.basePath, defaultDeviceId: doc.defaultDeviceId, defaultHttpsPort: doc.defaultHttpsPort, endpoints, stopOnPrerequisiteFailure: doc.stopOnPrerequisiteFailure !== false, schemaNotes: string(doc.schemaNotes) ? doc.schemaNotes : '', diagnostics: Array.isArray(doc.diagnostics) ? doc.diagnostics.filter(string) : [], ...(string(doc.importedAt) ? { importedAt: doc.importedAt } : {}) };
  });
  return { version: 1, documents };
}
export function readApiState(storage: Pick<Storage, 'getItem'>) {
  try { const raw = storage.getItem(apiStorageKey); return { state: raw ? normalizeApiState(JSON.parse(raw)) : { version: 1 as const, documents: [] }, error: '' }; }
  catch (error) { return { state: { version: 1 as const, documents: [] }, error: String(error) }; }
}
export function saveApiState(storage: Pick<Storage, 'setItem'>, documents: ApiDocument[]) {
  const state = normalizeApiState({ version: 1, documents });
  storage.setItem(apiStorageKey, JSON.stringify(state));
  return state;
}
export function cloneDocument(doc: ApiDocument, name: string): ApiDocument {
  const id = uid(), mapping = new Map(doc.endpoints.map(endpoint => [endpoint.id, uid()]));
  return { ...structuredClone(doc), id, name, endpoints: doc.endpoints.map(endpoint => ({ ...structuredClone(endpoint), id: mapping.get(endpoint.id)!, documentId: id, dependsOnIds: endpoint.dependsOnIds.map(old => mapping.get(old) || old) })) };
}
export function validateEndpoint(endpoint: ApiEndpoint): string[] {
  const errors: string[] = [];
  if(endpoint.responseExtract&&!/^[\w.$\[\]-]+\s*(?:→|->|=>)\s*[A-Za-z_][\w]*$/.test(endpoint.responseExtract))errors.push('响应变量提取应为字段路径 → 变量名；当前仅保存参数，不解析响应');
  if (!endpoint.name.trim()) errors.push('接口名称不能为空');
  if (!endpoint.path.startsWith('/') || /[\r\n\s]/.test(endpoint.path) || endpoint.path.startsWith('//')) errors.push('路径必须以单个 / 开始，不能包含空白');
  const names = endpoint.headers.filter(param => param.enabled && param.name.trim()).map(param => param.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) errors.push('Header 名称重复（不区分大小写）');
  if (endpoint.headers.some(param => param.enabled && (!param.name.trim() || /[\r\n]/.test(param.name + param.value)))) errors.push('Header 名称必填，且不能包含换行');
  for (const param of [...endpoint.pathParams, ...endpoint.query]) if (param.enabled && param.required && !param.value.trim()) errors.push(`必填参数缺失：${param.name}`);
  for (const match of endpoint.path.matchAll(/\{([^{}]+)\}/g)) if (!endpoint.pathParams.some(param => param.enabled && param.name === match[1] && param.value.trim())) errors.push(`Path 参数缺失：${match[1]}`);
  if (endpoint.requestBody.text && /json/i.test(endpoint.requestBody.contentType)) { try { JSON.parse(endpoint.requestBody.text); } catch { errors.push('JSON Body 格式无效；变量必须位于合法 JSON 字符串中'); } }
  if (!endpoint.expectedStatuses.length || endpoint.expectedStatuses.some(status => !Number.isInteger(status) || status < 100 || status > 599)) errors.push('请输入 100–599 范围内的期望状态码');
  if (!Number.isInteger(endpoint.prerequisiteOrder)) errors.push('前置顺序必须为整数');
  return errors;
}
export function validPort(port: number) { return Number.isInteger(port) && port >= 1 && port <= 65535; }
export function apiUrl(doc: ApiDocument, endpoint: ApiEndpoint, devices: Device[]) {
  const device = devices.find(item => item.id === (endpoint.targetOverride ? endpoint.targetOverride.deviceId : doc.defaultDeviceId));
  if (!device) return '请选择目标设备';
  const host = device.host.includes(':') && !device.host.startsWith('[') ? `[${device.host}]` : device.host;
  const port = endpoint.targetOverride?.port ?? doc.defaultHttpsPort;
  if (!validPort(port)) return 'HTTPS 端口无效';
  return `https://${host}:${port}${doc.basePath.replace(/\/$/, '')}${endpoint.path}`;
}
export function createRunPlan(doc: ApiDocument, devices: Device[]): { plan?: ApiRunPlan; errors: PlanError[] } {
  const errors: PlanError[] = [];
  if (!devices.some(device => device.id === doc.defaultDeviceId)) errors.push({ message: '请选择有效目标设备' });
  if (!validPort(doc.defaultHttpsPort)) errors.push({ message: '集合 HTTPS 端口必须为 1–65535 的整数' });
  if (doc.basePath && (!doc.basePath.startsWith('/') || doc.basePath.startsWith('//') || /[\s?#]/.test(doc.basePath))) errors.push({ message: 'basePath 必须是以 / 开始的路径，不包含查询串或空白' });
  const byId = new Map(doc.endpoints.map(endpoint => [endpoint.id, endpoint]));
  if (byId.size !== doc.endpoints.length) errors.push({ message: '接口 ID 重复' });
  const roots = new Set(doc.endpoints.filter(endpoint => endpoint.includeInBatch || endpoint.isPrerequisite).map(endpoint => endpoint.id));
  const chosen = new Set(roots), queue = [...roots];
  for (let index = 0; index < queue.length; index++) {
    const endpoint = byId.get(queue[index])!;
    for (const id of endpoint.dependsOnIds) {
      if (!byId.has(id)) { errors.push({ endpointId: endpoint.id, message: `${endpoint.name} 引用了已删除接口：${id}` }); continue; }
      if (!chosen.has(id)) { chosen.add(id); queue.push(id); }
      if (endpoint.isPrerequisite && !byId.get(id)!.isPrerequisite) errors.push({ endpointId: endpoint.id, message: `${endpoint.name} 是前置接口，却依赖普通接口 ${byId.get(id)!.name}；请统一阶段` });
    }
  }
  if (!chosen.size) errors.push({ message: '无可执行项，请勾选参与批量或前置接口' });
  for (const id of chosen) {
    const endpoint = byId.get(id)!;
    errors.push(...validateEndpoint(endpoint).map(message => ({ endpointId: id, message: `${endpoint.name}：${message}` })));
    if (endpoint.targetOverride && (!devices.some(device => device.id === endpoint.targetOverride!.deviceId) || !validPort(endpoint.targetOverride.port))) errors.push({ endpointId: id, message: `${endpoint.name} 的覆盖目标引用或端口无效` });
  }
  const visibleOrder = doc.endpoints;
  const order = new Map(visibleOrder.map((endpoint, index) => [endpoint.id, index]));
  const waiting = new Set(chosen), sorted: ApiEndpoint[] = [];
  while (waiting.size) {
    const ready = [...waiting].map(id => byId.get(id)!).filter(endpoint => endpoint.dependsOnIds.every(id => !waiting.has(id) && byId.has(id))).sort((a, b) => Number(b.isPrerequisite) - Number(a.isPrerequisite) || a.prerequisiteOrder - b.prerequisiteOrder || order.get(a.id)! - order.get(b.id)! || a.id.localeCompare(b.id));
    if (!ready.length) { for (const id of waiting) errors.push({ endpointId: id, message: `循环依赖或无效依赖：${byId.get(id)!.name}` }); break; }
    const next = ready[0]; waiting.delete(next.id); sorted.push(next);
  }
  if (errors.length) return { errors };
  return { errors: [], plan: { documentId: doc.id, documentName: doc.name, deviceId: doc.defaultDeviceId, port: doc.defaultHttpsPort, basePath: doc.basePath, stopOnPrerequisiteFailure: doc.stopOnPrerequisiteFailure, createdAt: new Date().toISOString(), steps: sorted.map((endpoint, index) => ({ endpointId: endpoint.id, name: endpoint.name, method: endpoint.method, path: endpoint.path, deviceId: endpoint.targetOverride?.deviceId || doc.defaultDeviceId, port: endpoint.targetOverride?.port ?? doc.defaultHttpsPort, phase: endpoint.isPrerequisite ? 'prerequisite' : 'normal', ordinal: index + 1, addedAsDependency: !endpoint.includeInBatch && doc.endpoints.some(item=>chosen.has(item.id)&&item.dependsOnIds.includes(endpoint.id)) })) } };
}
