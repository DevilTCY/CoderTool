import { useEffect, useRef, useState } from 'react';
import type { Device } from '../bridge';
import { HeaderTools } from '../components/Prototype';
import { importOpenApi } from '../features/api-test/import';
import { newDocument, newEndpoint, readApiState, uid, type ApiDocument, type ApiEndpoint, type ApiMethod, type ApiParam } from '../features/api-test/model';
import { IconApi, IconBullets, IconPlay, IconPlus, IconTrash, IconUpload } from '../icons';

type Ask = (options: { title: string; message: string; actions: { value: string; label: string; kind?: 'primary' | 'danger' }[] }) => Promise<string>;
type Props = { onIndex?: (index: { id: string; label: string; detail: string }[]) => void; devices: Device[]; ask: Ask; notice: (message: string) => void; error: (message: string) => void; markDirty: (value: boolean) => void; navigationGuard: { current: (() => Promise<boolean>) | null }; openDevices: () => void };

const shownMethods: ApiMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
const headerParam = (name: string, value: string): ApiParam => ({ id: uid(), name, value, enabled: true });

function sampleDocument(): ApiDocument {
  const doc = newDocument('基础接口');
  const health = { ...newEndpoint(doc.id), name: '健康检查', method: 'GET' as const, path: '/v1/health', headers: [headerParam('Accept', 'application/json')], requestBody: { contentType: 'application/json', text: '' } };
  const login = { ...newEndpoint(doc.id), name: '取得令牌', method: 'POST' as const, path: '/v1/auth/token', headers: [headerParam('Content-Type', 'application/json')], requestBody: { contentType: 'application/json', text: '{"username":"demo"}' } };
  const apply = { ...newEndpoint(doc.id), name: '下发配置', method: 'POST' as const, path: '/v1/config/apply', headers: [headerParam('Authorization', 'Bearer ${token}')], requestBody: { contentType: 'application/json', text: '{"mode":"preview"}' }, dependsOnIds: [login.id] };
  return { ...doc, endpoints: [health, login, apply] };
}

function headerLines(endpoint: ApiEndpoint) {
  return endpoint.headers.filter(item => item.enabled && item.name.trim()).map(item => `${item.name}: ${item.value}`).join('\n');
}

function parseHeaders(text: string): ApiParam[] {
  return text.split(/\r?\n/).flatMap(line => {
    const at = line.indexOf(':');
    if (at < 1) return [];
    const name = line.slice(0, at).trim();
    if (!name) return [];
    return [headerParam(name, line.slice(at + 1).trim())];
  });
}

function dependencyCycle(start: string, deps: (id: string) => string[]) {
  const seen = new Set<string>();
  const stack = new Set<string>();
  const visit = (id: string): boolean => {
    if (stack.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    stack.add(id);
    if (deps(id).some(visit)) return true;
    stack.delete(id);
    return false;
  };
  return visit(start);
}

function planOrder(doc: ApiDocument, endpointId: string) {
  const byId = new Map(doc.endpoints.map(item => [item.id, item]));
  const deps = (id: string) => byId.get(id)?.dependsOnIds || [];
  if (dependencyCycle(endpointId, deps)) return null;
  const order: ApiEndpoint[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id) || !byId.has(id)) return;
    seen.add(id);
    deps(id).forEach(visit);
    const item = byId.get(id);
    if (item) order.push(item);
  };
  visit(endpointId);
  return order;
}

function bodyFields(text: string) {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    return Object.keys(parsed).slice(0, 12);
  } catch {
    return [];
  }
}

/** v12 API 页：整理接口并生成调用顺序，不发送请求。 */
export function ApiTestPage({ notice, markDirty, navigationGuard }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [storageError] = useState(() => readApiState(localStorage).error);
  const [documents, setDocuments] = useState<ApiDocument[]>(() => {
    const loaded = readApiState(localStorage);
    return loaded.error || loaded.state.documents.length ? loaded.state.documents : [sampleDocument()];
  });
  const [documentId, setDocumentId] = useState(() => documents[0]?.id || '');
  const [endpointId, setEndpointId] = useState(() => documents[0]?.endpoints[0]?.id || '');
  const [tab, setTab] = useState<'params' | 'deps'>('params');
  const [headerText, setHeaderText] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ApiEndpoint[] | null>(null);
  const [stale, setStale] = useState(false);
  const doc = documents.find(item => item.id === documentId) || documents[0];
  const endpoint = doc?.endpoints.find(item => item.id === endpointId) || doc?.endpoints[0];
  useEffect(() => {
    markDirty(false);
    navigationGuard.current = null;
    return () => { navigationGuard.current = null; };
  }, [markDirty, navigationGuard]);
  const replaceDoc = (next: ApiDocument) => setDocuments(old => old.map(item => item.id === next.id ? next : item));
  const touch = () => { if (preview) setStale(true); };
  const updateEndpoint = (patch: Partial<ApiEndpoint>) => {
    if (!doc || !endpoint) return;
    replaceDoc({ ...doc, endpoints: doc.endpoints.map(item => item.id === endpoint.id ? { ...item, ...patch } : item) });
    touch();
  };
  const selectDocument = (id: string) => {
    const next = documents.find(item => item.id === id);
    setDocumentId(id);
    setEndpointId(next?.endpoints[0]?.id || '');
    setPreview(null);
    setStale(false);
  };
  const selectEndpoint = (id: string) => { setEndpointId(id); setPreview(null); setStale(false); };
  const addDocument = () => {
    const next = newDocument('新接口组');
    setDocuments(old => [...old, next]);
    setDocumentId(next.id);
    setEndpointId('');
    setPreview(null);
    setStale(false);
  };
  const deleteDocument = () => {
    if (!doc) return;
    if (documents.length <= 1) { notice('至少保留一组'); return; }
    const next = documents.filter(item => item.id !== doc.id);
    setDocuments(next);
    setDocumentId(next[0].id);
    setEndpointId(next[0].endpoints[0]?.id || '');
    setPreview(null);
    setStale(false);
  };
  const addEndpoint = () => {
    if (!doc) return;
    const next = { ...newEndpoint(doc.id), path: '/v1/new' };
    replaceDoc({ ...doc, endpoints: [...doc.endpoints, next] });
    setEndpointId(next.id);
    setPreview(null);
    setStale(false);
  };
  const deleteEndpoint = () => {
    if (!doc || !endpoint) return;
    const next = doc.endpoints.filter(item => item.id !== endpoint.id).map(item => ({ ...item, dependsOnIds: item.dependsOnIds.filter(id => id !== endpoint.id) }));
    replaceDoc({ ...doc, endpoints: next });
    setEndpointId(next[0]?.id || '');
    setPreview(null);
    setStale(false);
  };
  const toggleDep = (depId: string, on: boolean) => {
    if (!doc || !endpoint) return;
    const dependsOnIds = on ? [...endpoint.dependsOnIds, depId] : endpoint.dependsOnIds.filter(id => id !== depId);
    const trial = doc.endpoints.map(item => item.id === endpoint.id ? { ...item, dependsOnIds } : item);
    if (dependencyCycle(endpoint.id, id => trial.find(item => item.id === id)?.dependsOnIds || [])) { notice('不能形成循环依赖'); return; }
    replaceDoc({ ...doc, endpoints: trial });
    touch();
  };
  const buildPlan = () => {
    if (!doc || !endpoint) return;
    const order = planOrder(doc, endpoint.id);
    if (!order) { notice('依赖关系存在循环，无法生成计划'); return; }
    setPreview(order);
    setStale(false);
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) { notice('请选择 .json 文件'); return; }
    if (file.size > 1.5 * 1024 * 1024) { notice('文件超过 1.5MB'); return; }
    const parsed = importOpenApi(await file.text());
    if (parsed.error || !parsed.document?.endpoints.length) { notice(parsed.error || '未解析出可用接口'); return; }
    const incoming = { ...parsed.document, name: file.name.replace(/\.json$/i, ''), endpoints: parsed.document.endpoints.slice(0, 75) };
    setDocuments(old => [...old, incoming]);
    setDocumentId(incoming.id);
    setEndpointId(incoming.endpoints[0]?.id || '');
    setPreview(null);
    setStale(false);
    notice(`已导入 ${incoming.endpoints.length} 个接口`);
  };
  const pathParams = [...(endpoint?.path.matchAll(/\{(\w+)\}/g) || [])].map(match => match[1]);
  const fields = endpoint ? bodyFields(endpoint.requestBody.text) : [];
  const headers = endpoint ? headerText[endpoint.id] ?? headerLines(endpoint) : '';
  return <div className="v10 v10-page api-v10">
    <HeaderTools page="/api"><button type="button" className="btn" onClick={() => fileRef.current?.click()}><IconUpload size={15} />导入 OpenAPI</button><input ref={fileRef} className="hide" type="file" accept=".json" aria-label="导入 OpenAPI" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void importFile(file); }} /></HeaderTools>
    {storageError && <div className="note danger" role="alert">{storageError}。原始文档未自动覆盖。</div>}
    <div className="grid g3-api fill">
      <section className="panel"><header className="panel-hd"><div><h2>接口组</h2></div></header><div className="panel-bd tight"><div className="stack" style={{ height: '100%' }}><div className="rows" style={{ border: '1px solid var(--c-line)', borderRadius: 9 }}>{documents.map(item => <button key={item.id} type="button" className={`rowitem ${item.id === doc?.id ? 'on' : ''}`} onClick={() => selectDocument(item.id)}><div className="t"><b>{item.name}</b><small>{item.endpoints.length} 个接口</small></div></button>)}</div><div className="btn-row"><button type="button" className="btn sm" onClick={addDocument}><IconPlus size={14} />新增组</button><button type="button" className="btn sm danger" onClick={deleteDocument}><IconTrash size={14} />删除组</button></div></div></div></section>
      <section className="panel"><header className="panel-hd"><div><h2>接口</h2></div>{doc && <span className="tag">{doc.endpoints.length} 个</span>}</header><div className="panel-bd tight"><div className="stack" style={{ height: '100%' }}><div className="rows" style={{ border: '1px solid var(--c-line)', borderRadius: 9 }}>{doc?.endpoints.length ? doc.endpoints.map(item => <button key={item.id} type="button" className={`rowitem ${item.id === endpoint?.id ? 'on' : ''}`} onClick={() => selectEndpoint(item.id)}><span className={`method ${item.method.toLowerCase()}`}>{item.method}</span><div className="t"><b>{item.name}</b><small className="mono">{item.path}</small></div></button>) : <p className="hint" style={{ padding: 12 }}>暂无接口</p>}</div><div className="btn-row"><button type="button" className="btn sm" disabled={!doc} onClick={addEndpoint}><IconPlus size={14} />新增接口</button>{endpoint && <button type="button" className="btn sm danger" onClick={deleteEndpoint}><IconTrash size={14} />删除接口</button>}</div></div></div></section>
      <section className="panel"><header className="panel-hd"><div><h2>定义</h2><div className="sub">修改会立刻使已生成的计划失效</div></div>{stale && preview && <span className="tag warn">计划已过期</span>}</header>
        <div className="panel-bd">{endpoint && doc ? <div className="stack">
          <div className="form c3">
            <label className="field"><span>名称</span><input value={endpoint.name} onChange={event => updateEndpoint({ name: event.target.value })} /></label>
            <label className="field"><span>方法</span><select value={endpoint.method} onChange={event => updateEndpoint({ method: event.target.value as ApiMethod })}>{(shownMethods.includes(endpoint.method) ? shownMethods : [endpoint.method, ...shownMethods]).map(method => <option key={method}>{method}</option>)}</select></label>
            <label className="field"><span>路径</span><input value={endpoint.path} onChange={event => updateEndpoint({ path: event.target.value })} /></label>
          </div>
          <label className="field"><span>请求头</span><textarea value={headers} placeholder="每行一个，如 Authorization: Bearer ${token}" onChange={event => { setHeaderText(old => ({ ...old, [endpoint.id]: event.target.value })); updateEndpoint({ headers: parseHeaders(event.target.value) }); }} /></label>
          <label className="field"><span>请求体</span><textarea value={endpoint.requestBody.text} placeholder='{"key":"value"}' onChange={event => updateEndpoint({ requestBody: { ...endpoint.requestBody, text: event.target.value } })} /></label>
          <div className="tabs" role="tablist"><button type="button" role="tab" className={tab === 'params' ? 'on' : ''} aria-selected={tab === 'params'} onClick={() => setTab('params')}>请求参数</button><button type="button" role="tab" className={tab === 'deps' ? 'on' : ''} aria-selected={tab === 'deps'} onClick={() => setTab('deps')}>前置接口</button></div>
          {tab === 'params' ? <div className="plan-list">{pathParams.map(name => <div key={name}><b className="mono">{`{${name}}`}</b><span className="muted">路径参数</span></div>)}{fields.map(name => <div key={name}><b className="mono">{name}</b><span className="muted">请求体字段</span></div>)}{!pathParams.length && !fields.length && <div className="muted">路径中没有参数</div>}</div>
            : <div className="stack">{doc.endpoints.filter(item => item.id !== endpoint.id).map(item => <label key={item.id} className="switchrow" style={{ padding: '6px 0' }}><div><b>{item.name}</b><small className="mono">{item.method} {item.path}</small></div><input type="checkbox" checked={endpoint.dependsOnIds.includes(item.id)} onChange={event => toggleDep(item.id, event.target.checked)} /></label>)}{doc.endpoints.length < 2 && <p className="hint">没有其他接口可作为前置</p>}<div className="note">前置接口会按依赖顺序排在计划前面；形成循环依赖时会被拒绝。</div></div>}
        </div> : <div className="empty"><div className="box"><IconApi size={26} /></div><b>这个接口组还没有接口</b><p>新增一个接口，或导入 OpenAPI JSON。</p><div className="btn-row"><button type="button" className="btn primary" onClick={addEndpoint}><IconPlus size={15} />新增接口</button></div></div>}</div>
      </section>
    </div>
    <section className="panel"><div className="panel-bd tight">
      <div className="row between"><b>请求计划</b><button type="button" className="btn sm primary" disabled={!endpoint} onClick={buildPlan}><IconPlay size={14} />生成请求计划</button></div>
      <div style={{ marginTop: 8 }}>{preview ? <div className="stack"><div className="plan-list">{preview.map((item, index) => <div key={item.id}><span className="muted mono">{index + 1}</span><span className={`method ${item.method.toLowerCase()}`}>{item.method}</span><b className="mono">{item.path}</b><span className="grow" /><span className="muted">{item.name}</span></div>)}</div><div className="note">计划只描述调用顺序，<b>不会发送任何请求</b>。</div></div> : <div className="empty"><div className="box"><IconBullets size={26} /></div><b>尚未生成请求计划</b><p>选择接口后点「生成请求计划」，会按前置依赖做拓扑排序。</p></div>}</div>
    </div></section>
  </div>;
}
