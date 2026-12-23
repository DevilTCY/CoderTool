import { parseDocument } from 'yaml';
import { methods, newDocument, newEndpoint, object, redactJson, sensitiveName, uid, type ApiDocument, type ApiEndpoint, type ApiParam } from './model.ts';
export type ImportResult = { document?: ApiDocument; diagnostics: string[]; skipped: number; error?: string };
export type ConflictPolicy = 'ask' | 'skip' | 'keep' | 'overwrite';
const str = (value: unknown) => typeof value === 'string' ? value : '';
function displayReference(value: string) {
  try { const url = new URL(value, 'https://local-reference.invalid'); url.username = ''; url.password = ''; for (const key of [...url.searchParams.keys()]) if (sensitiveName(key)) url.searchParams.set(key, '[已过滤]'); return value.startsWith('#') ? value : value.startsWith('http') ? url.toString() : `${url.pathname}${url.search}${url.hash}`; } catch { return '[无法解析的引用地址]'; }
}
export function endpointKey(endpoint: Pick<ApiEndpoint, 'method' | 'path'>) { return `${endpoint.method} ${endpoint.path.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/'}`; }
export function mergeEndpoints(target: ApiDocument, incoming: ApiDocument, policy: ConflictPolicy) {
  const endpoints = structuredClone(target.endpoints), idMap = new Map<string, string>();
  let skipped = 0, conflicts = 0;
  for (const source of incoming.endpoints) {
    const match = endpoints.findIndex(endpoint => endpointKey(endpoint) === endpointKey(source));
    if (match >= 0) {
      conflicts++;
      if (policy === 'ask') throw Error(`重复接口 ${endpointKey(source)}，请选择跳过、保留两条或覆盖当前草稿`);
      if (policy === 'skip') { idMap.set(source.id, endpoints[match].id); skipped++; continue; }
      if (policy === 'overwrite') { const id = endpoints[match].id; idMap.set(source.id, id); endpoints[match] = { ...structuredClone(source), id, documentId: target.id }; continue; }
    }
    const id = uid(); idMap.set(source.id, id); endpoints.push({ ...structuredClone(source), id, documentId: target.id });
  }
  // Remap only incoming references; existing endpoints and their stable IDs are preserved.
  const added = new Set(idMap.values());
  for (const endpoint of endpoints) if (added.has(endpoint.id) && incoming.endpoints.some(source => idMap.get(source.id) === endpoint.id && (policy !== 'skip' || !target.endpoints.some(old => old.id === endpoint.id)))) endpoint.dependsOnIds = endpoint.dependsOnIds.map(id => idMap.get(id) || id);
  return { document: { ...target, endpoints, diagnostics: [...target.diagnostics, ...incoming.diagnostics] }, skipped, conflicts };
}
export function importOpenApi(source: string): ImportResult {
  const diagnostics: string[] = [];
  const warn = (message: string) => { if (!diagnostics.includes(message)) diagnostics.push(message); };
  try {
    if (new TextEncoder().encode(source).byteLength > 5 * 1024 * 1024) throw Error('文件超过 5 MiB，请拆分文档后导入');
    const yaml = parseDocument(source, { uniqueKeys: true, strict: true, prettyErrors: false });
    if (yaml.errors.length) throw Error(yaml.errors.map(error => error.message).join('\n'));
    yaml.warnings.forEach(warning => warn(warning.message));
    const root: unknown = yaml.toJS({ maxAliasCount: 50 });
    if (!object(root)) throw Error('文档根节点必须是对象');
    const version = root.swagger === '2.0' ? 'openapi2' : /^3\.(0|1)(\.|$)/.test(str(root.openapi)) ? 'openapi3' : undefined;
    if (!version) throw Error('仅支持 Swagger 2.0 和 OpenAPI 3.0 / 3.1');
    if (!object(root.paths)) throw Error('缺少有效 paths，原集合未改动');
    let scanned = 0;
    const scan = (value: unknown, ancestors: Set<object>, path: string, depth: number) => {
      if (!value || typeof value !== 'object') return;
      if (++scanned > 30000 || depth > 50) throw Error('文档结构过深或过大，已停止解析');
      if (ancestors.has(value)) throw Error('YAML 包含循环别名，无法安全解析');
      const next = new Set(ancestors); next.add(value);
      if (object(value) && typeof value.$ref === 'string' && !value.$ref.startsWith('#/')) warn(`${path}：外部引用 ${displayReference(value.$ref)} 未读取，不会联网或读取其它文件`);
      for (const [key, item] of Object.entries(value)) scan(item, next, `${path}/${key}`, depth + 1);
    };
    scan(root, new Set(), '#', 0);
    let resolvedNodes = 0;
    const resolve = (value: unknown, trail: string[] = [], depth = 0): unknown => {
      if (++resolvedNodes > 30000) { warn('复杂 schema 未完全展开：超过安全展开预算'); return { description: '未完全展开：超过安全预算' }; }
      if (depth > 16) { warn('复杂 schema 未完全展开：达到深度限制'); return { description: '未完全展开：深度限制' }; }
      if (Array.isArray(value)) return value.map(item => resolve(item, trail, depth + 1));
      if (!object(value)) return value;
      if (typeof value.$ref === 'string') {
        const ref = value.$ref;
        if (!ref.startsWith('#/')) return { description: `外部引用未读取：${displayReference(ref)}` };
        if (trail.includes(ref)) { warn(`循环引用 ${displayReference(ref)}：schema 未完全展开`); return { description: `循环引用未完全展开：${displayReference(ref)}` }; }
        let target: unknown = root;
        for (const raw of ref.slice(2).split('/')) {
          const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
          if (!object(target) || !Object.prototype.hasOwnProperty.call(target, key)) { target = undefined; break; }
          target = target[key];
        }
        if (!target) { warn(`无法解析内部引用 ${displayReference(ref)}，未完全展开`); return { description: `未解析引用：${displayReference(ref)}` }; }
        const expanded = resolve(target, [...trail, ref], depth + 1);
        const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== '$ref'));
        return object(expanded) ? { ...expanded, ...resolve(siblings, [...trail, ref], depth + 1) as object } : expanded;
      }
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, trail, depth + 1)]));
    };
    const resolveTop = (value: unknown, trail: string[] = []): unknown => {
      if (!object(value) || typeof value.$ref !== 'string') return value;
      const ref = value.$ref;
      if (!ref.startsWith('#/')) { warn(`外部引用未读取：${displayReference(ref)}`); return {}; }
      if (trail.includes(ref) || trail.length > 32) { warn(`循环或过深引用未展开：${displayReference(ref)}`); return {}; }
      let target: unknown = root;
      for (const part of ref.slice(2).split('/')) { const key = part.replace(/~1/g, '/').replace(/~0/g, '~'); if (!object(target) || !Object.prototype.hasOwnProperty.call(target, key)) { target = undefined; break; } target = target[key]; }
      if (!target) { warn(`引用无法解析：${displayReference(ref)}`); return {}; }
      const expanded = resolveTop(target, [...trail, ref]);
      return object(expanded) ? { ...expanded, ...Object.fromEntries(Object.entries(value).filter(([key]) => key !== '$ref')) } : expanded;
    };
    const info = object(root.info) ? root.info : {};
    const doc = newDocument(str(info.title) || '导入的 API 文档');
    doc.origin = version; doc.importedAt = new Date().toISOString(); doc.description = str(info.description);
    if (version === 'openapi2') {
      doc.basePath = str(root.basePath);
      if (root.host) warn(`文档 host ${displayReference(str(root.host))} 仅作参考，目标须从统一设备库选择`);
      if (Array.isArray(root.schemes) && !root.schemes.includes('https')) warn('文档未声明 HTTPS；本工具仅生成 HTTPS 计划');
    } else if (Array.isArray(root.servers) && object(root.servers[0])) {
      const server = str(root.servers[0].url);
      if (/\{[^}]+\}/.test(server)) warn('servers 含变量，basePath 未自动解析，请手动确认');
      else { try { doc.basePath = new URL(server, 'https://openapi.invalid').pathname.replace(/\/$/, ''); } catch { warn('servers URL 无法解析，请手动设置 basePath'); } }
      if (server) warn(`servers ${displayReference(server)} 仅作参考，不读取远端；目标须从设备库选择`);
    }
    const schemas = version === 'openapi2' ? root.definitions : object(root.components) ? root.components.schemas : undefined;
    // Keep structural documentation; do not preserve sample credential values or arbitrary executable extensions.
    const schemaOutline = (value: unknown, depth = 0, sensitive = false): unknown => {
      if (depth > 12) return { description: '未完全展开' };
      if (Array.isArray(value)) return value.map(item => schemaOutline(item, depth + 1, sensitive));
      if (!object(value)) return value;
      return Object.fromEntries(Object.entries(value).filter(([key]) => !['example', 'examples', 'default'].includes(key) && !(sensitive && ['enum', 'const', 'value', 'pattern'].includes(key)) && !key.startsWith('x-')).map(([key, item]) => [key, key === '$ref' && typeof item === 'string' ? displayReference(item) : sensitiveName(key) && !object(item) ? '[敏感值已过滤]' : schemaOutline(item, depth + 1, sensitive || sensitiveName(key))]));
    };
    const security = version === 'openapi2' ? root.securityDefinitions : object(root.components) ? root.components.securitySchemes : undefined;
    doc.schemaNotes = JSON.stringify({ schemas: schemaOutline(resolve(schemas || {})), securitySchemes: schemaOutline(resolve(security || {})), note: '安全方案仅作说明，导入文档不作为执行脚本。示例中的凭据字段已过滤。' }, null, 2);
    let skipped = 0;
    for (const [path, rawItem] of Object.entries(root.paths)) {
      if (!path.startsWith('/')) { warn(`非法 Path ${path}，已跳过`); skipped++; continue; }
      const expanded = resolveTop(rawItem);
      if (!object(expanded)) { warn(`${path} 路径对象无效，已跳过`); skipped++; continue; }
      const operations = Object.entries(expanded).filter(([method]) => methods.includes(method.toUpperCase() as typeof methods[number]));
      if (!operations.length) { warn(`${path} 缺少支持的 HTTP Method，未生成接口`); skipped++; }
      for (const [key] of Object.entries(expanded)) if (!methods.includes(key.toUpperCase() as typeof methods[number]) && !['parameters', 'summary', 'description', 'servers', '$ref'].includes(key) && !key.startsWith('x-')) warn(`${path} 的 ${key} 未作为 HTTP 接口导入`);
      for (const [method, sourceOperation] of operations) {
        const rawOperation = resolveTop(sourceOperation);
        if (!object(rawOperation)) { warn(`${method.toUpperCase()} ${path} 操作格式无效，已跳过`); skipped++; continue; }
        const endpoint = newEndpoint(doc.id); endpoint.method = method.toUpperCase() as ApiEndpoint['method']; endpoint.path = path;
        endpoint.name = str(rawOperation.operationId) || str(rawOperation.summary) || `${endpoint.method} ${path}`;
        endpoint.summary = str(rawOperation.summary); endpoint.description = str(rawOperation.description);
        endpoint.tag = Array.isArray(rawOperation.tags) ? rawOperation.tags.filter(item => typeof item === 'string').join(', ') || '未分组' : '未分组';
        const inherited = Array.isArray(expanded.parameters) ? expanded.parameters : [];
        const operationParams = Array.isArray(rawOperation.parameters) ? rawOperation.parameters : [];
        const combined = new Map<string, Record<string, unknown>>();
        for (const raw of [...inherited, ...operationParams]) { const param = resolve(raw); if (!object(param) || !str(param.name) || !str(param.in)) { warn(`${endpoint.method} ${path} 有无法解析的参数，未生成该参数`); continue; } combined.set(`${param.in}:${param.name}`, param); }
        for (const param of combined.values()) {
          const schema = object(param.schema) ? param.schema : param;
          const example = param.example ?? schema.example;
          const item: ApiParam = { id: uid(), name: str(param.name), value: sensitiveName(str(param.name)) || example === undefined ? '' : typeof example === 'string' ? example : JSON.stringify(redactJson(example)), enabled: true, sensitive: sensitiveName(str(param.name)), required: param.required === true || param.in === 'path', schemaText: JSON.stringify(schemaOutline(schema, 0, sensitiveName(str(param.name))), null, 2) };
          if (param.in === 'header') endpoint.headers.push(item);
          else if (param.in === 'query') endpoint.query.push(item);
          else if (param.in === 'path') endpoint.pathParams.push(item);
          else if (param.in === 'body') { endpoint.description += `\nBody schema：${JSON.stringify(schemaOutline(schema))}`; if (example !== undefined) endpoint.requestBody.text = JSON.stringify(redactJson(example), null, 2); }
          else if (param.in === 'formData') { endpoint.requestBody.contentType = 'application/x-www-form-urlencoded'; endpoint.description += `\n表单参数 ${item.name}（仅文档，未自动生成正文）`; }
          else warn(`${endpoint.method} ${path}：不支持参数位置 ${str(param.in)}`);
        }
        for (const match of path.matchAll(/\{([^{}]+)\}/g)) if (!endpoint.pathParams.some(param => param.name === match[1])) { endpoint.pathParams.push({ id: uid(), name: match[1], value: '', enabled: true, required: true }); warn(`${endpoint.method} ${path}：补充缺失的 Path 参数 ${match[1]}，值待填写`); }
        const body = resolve(rawOperation.requestBody);
        if (object(body) && object(body.content)) {
          const contentType = Object.keys(body.content).find(key => /json/i.test(key)) || Object.keys(body.content)[0];
          if (contentType) { endpoint.requestBody.contentType = contentType; const content = body.content[contentType]; if (object(content)) { if (content.example !== undefined && /json/i.test(contentType)) endpoint.requestBody.text = JSON.stringify(redactJson(content.example), null, 2); endpoint.description += `\nBody schema：${JSON.stringify(schemaOutline(content.schema || {}))}`; } }
        }
        const responses = object(rawOperation.responses) ? rawOperation.responses : {};
        endpoint.expectedStatuses = Object.keys(responses).filter(key => /^\d{3}$/.test(key) && Number(key) >= 100 && Number(key) <= 599).map(Number);
        if (!endpoint.expectedStatuses.length) { endpoint.expectedStatuses = [200]; warn(`${endpoint.method} ${path} 没有具体状态码，期望值暂设 200，请确认；这不是执行结果`); }
        if (Object.keys(responses).some(key => !/^\d{3}$/.test(key))) warn(`${endpoint.method} ${path} 的 default/范围响应仅作说明，不自动展开为状态码`);
        endpoint.description += `\nResponses：${JSON.stringify(schemaOutline(resolve(responses)))}`;
        if (rawOperation.security || root.security) endpoint.description += `\n认证要求：${JSON.stringify(schemaOutline(rawOperation.security || root.security))}；请手动选择认证类型，凭据仅本次会话使用。`;
        if (doc.endpoints.some(item => endpointKey(item) === endpointKey(endpoint))) warn(`重复接口 ${endpointKey(endpoint)}，导入时需选择冲突处理策略`);
        doc.endpoints.push(endpoint);
      }
    }
    if (!doc.endpoints.length) throw Error('没有可导入的接口，请检查 paths/method；原集合未改动');
    doc.diagnostics = diagnostics;
    return { document: doc, diagnostics, skipped };
  } catch (error) { return { diagnostics, skipped: 0, error: error instanceof Error ? error.message : String(error) }; }
}
