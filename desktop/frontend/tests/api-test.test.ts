import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiUrl, cloneDocument, createRunPlan, newDocument, newEndpoint, normalizeApiState, readApiState, saveApiState, validateEndpoint, type ApiDocument } from '../src/features/api-test/model.ts';
import { endpointKey, importOpenApi, mergeEndpoints } from '../src/features/api-test/import.ts';
import { filterTasks } from '../src/features/tasks.ts';
const devices = [{ id: 'master', host: '2001:db8::1', port: 22, user: 'root' }];
function scenario(): ApiDocument {
  const doc = newDocument('DHCP API'); doc.defaultDeviceId = 'master'; doc.defaultHttpsPort = 4401;
  doc.endpoints = ['/auth/login', '/health', '/leases'].map((path, index) => ({ ...newEndpoint(doc.id), name: path, path, isPrerequisite: index < 2, prerequisiteOrder: index === 0 ? 10 : 20 }));
  doc.endpoints[0].method = 'POST'; doc.endpoints[2].dependsOnIds = doc.endpoints.slice(0, 2).map(endpoint => endpoint.id);
  return doc;
}
test('stable plan schedules prerequisites, respects dependencies and inserts unselected dependencies once', () => {
  const doc = scenario(); doc.endpoints[0].includeInBatch = false;
  const result = createRunPlan(doc, devices);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.plan?.steps.map(step => step.path), ['/auth/login', '/health', '/leases']);
  assert.equal(result.plan?.steps[0].addedAsDependency, true);
  assert.equal(new Set(result.plan?.steps.map(step => step.endpointId)).size, 3);
  assert.equal(result.plan?.port, 4401);
  assert.equal(result.plan?.documentName, 'DHCP API');
  assert.equal(apiUrl(doc, doc.endpoints[0], devices), 'https://[2001:db8::1]:4401/auth/login');
});
test('cycles, orphan references, stage conflicts, invalid ports and empty plans never return a plan', () => {
  const cycle = scenario(); cycle.endpoints[0].dependsOnIds = [cycle.endpoints[1].id]; cycle.endpoints[1].dependsOnIds = [cycle.endpoints[0].id];
  assert.equal(createRunPlan(cycle, devices).plan, undefined); assert.match(createRunPlan(cycle, devices).errors.map(error => error.message).join(), /循环/);
  const missing = scenario(); missing.endpoints[2].dependsOnIds.push('removed'); assert.match(createRunPlan(missing, devices).errors.map(error => error.message).join(), /已删除/);
  const conflict = scenario(); conflict.endpoints[0].dependsOnIds = [conflict.endpoints[2].id]; assert.match(createRunPlan(conflict, devices).errors.map(error => error.message).join(), /普通接口/);
  const empty = scenario(); empty.endpoints.forEach(endpoint => {endpoint.includeInBatch=false;endpoint.isPrerequisite=false;}); assert.match(createRunPlan(empty, devices).errors.map(error => error.message).join(), /无可执行项/);
  assert.equal(createRunPlan(scenario(), []).plan, undefined);
  const port = scenario(); port.defaultHttpsPort = 0; assert.equal(createRunPlan(port, devices).plan, undefined);
  const override = scenario(); override.endpoints[0].targetOverride = { deviceId: '', port: 443 }; assert.equal(apiUrl(override, override.endpoints[0], devices), '请选择目标设备'); assert.equal(createRunPlan(override, devices).plan, undefined);
});
test('same-stage ties follow the visible interface order and retain each interface identity', () => {
  const doc = scenario(); doc.endpoints.forEach(endpoint => { endpoint.isPrerequisite = false; endpoint.dependsOnIds = []; endpoint.prerequisiteOrder = 10; });
  doc.endpoints[0].tag = 'A'; doc.endpoints[1].tag = 'B'; doc.endpoints[2].tag = 'A';
  assert.deepEqual(createRunPlan(doc, devices).plan?.steps.map(step => step.path), ['/auth/login', '/health', '/leases']);
});
test('request validation detects case-insensitive duplicate headers, invalid JSON and missing Path values', () => {
  const endpoint = scenario().endpoints[0]; endpoint.path = '/leases/{id}';
  endpoint.headers = ['Accept', 'accept'].map((name, index) => ({ id: String(index), name, value: 'json', enabled: true })); endpoint.requestBody.text = '{invalid';
  const errors = validateEndpoint(endpoint).join(); assert.match(errors, /重复/); assert.match(errors, /JSON/); assert.match(errors, /Path/);
});
test('storage and export preserve only schema fields and redact secrets, leaving failed writes dirty to callers', () => {
  const doc = scenario(), endpoint = doc.endpoints[0]; endpoint.authType = 'bearer';
  endpoint.headers.push({ id: 'h', name: 'Authorization', value: 'PRIVATE-TOKEN', enabled: true });
  endpoint.query.push({ id: 'q', name: 'custom', value: 'PRIVATE-KEY', enabled: true, sensitive: true });
  endpoint.requestBody.text = JSON.stringify({ password: 'PRIVATE-PASS', nested: { access_token: 'PRIVATE-ACCESS' }, normal: 'kept' });
  let written = ''; saveApiState({ setItem: (_key, value) => { written = value; } }, [doc]);
  assert.equal(/PRIVATE-/.test(written), false); assert.match(written, /kept/); assert.equal(endpoint.headers[0].value, 'PRIVATE-TOKEN', 'session value remains in memory');
  assert.throws(() => saveApiState({ setItem: () => { throw Error('quota'); } }, [doc]), /quota/);
  assert.ok(readApiState({ getItem: () => '{broken' }).error);
  assert.throws(() => normalizeApiState({ version: 99, documents: [] }), /损坏/);
  endpoint.requestBody.contentType = 'text/plain'; endpoint.requestBody.text = 'PRIVATE-RAW'; assert.equal(JSON.stringify(normalizeApiState({ version: 1, documents: [doc] })).includes('PRIVATE-RAW'), false);
  const copy = cloneDocument(doc, 'copy'); assert.notEqual(copy.id, doc.id); assert.deepEqual(copy.endpoints[2].dependsOnIds, copy.endpoints.slice(0, 2).map(item => item.id));
});
test('Swagger 2 JSON and OpenAPI 3 YAML import actual operations and retain descriptions without executing text', () => {
  const swagger = importOpenApi(JSON.stringify({ swagger: '2.0', info: { title: 'Swagger' }, basePath: '/v2', definitions: { Lease: { type: 'object', properties: { id: { type: 'string' } } } }, paths: { '/leases': { get: { summary: '<script>window.pwned=true</script>', parameters: [{ name: 'q', in: 'query', type: 'string' }], responses: { 200: { description: 'ok', schema: { $ref: '#/definitions/Lease' } } } } } } }));
  assert.equal(swagger.document?.origin, 'openapi2'); assert.equal(swagger.document?.endpoints[0].query[0].name, 'q'); assert.match(swagger.document!.endpoints[0].summary, /<script>/);
  const yaml = importOpenApi("openapi: 3.1.0\ninfo:\n  title: YAML API\nservers:\n  - url: https://ignored.invalid/api\npaths:\n  /health:\n    get:\n      tags: [Health]\n      responses:\n        '200':\n          description: ok\n");
  assert.equal(yaml.document?.origin, 'openapi3'); assert.equal(yaml.document?.basePath, '/api'); assert.equal(yaml.document?.endpoints[0].method, 'GET');
  const json3 = importOpenApi(JSON.stringify({ openapi: '3.0.3', info: { title: 'JSON3' }, paths: { '/post': { post: { requestBody: { content: { 'application/json': { example: { token: 'PRIVATE', name: 'visible' } } } }, responses: { 201: { description: 'created' } } } } } }));
  assert.equal(json3.document?.endpoints[0].expectedStatuses[0], 201); assert.equal(JSON.stringify(json3.document).includes('PRIVATE'), false);
});
test('import diagnoses external/cyclic refs, invalid operations and malformed files without a request', () => {
  const result = importOpenApi(JSON.stringify({ openapi: '3.0.0', components: { schemas: { Node: { $ref: '#/components/schemas/Node' } } }, paths: { '/x': { get: { responses: { 200: { $ref: 'https://external.invalid/file?token=PRIVATE' } } } }, '/bad': { get: false } } }));
  assert.ok(result.document); assert.equal(result.skipped, 1); assert.match(result.diagnostics.join(), /外部引用/); assert.match(result.diagnostics.join(), /循环引用/); assert.equal(result.diagnostics.join().includes('PRIVATE'), false);
  assert.ok(importOpenApi('{broken').error); assert.ok(importOpenApi('openapi: 3.0.0\npaths: {}').error);
  const duplicateYaml = importOpenApi("openapi: 3.0.0\npaths:\n  /x:\n    get: {}\n    get: {}\n"); assert.ok(duplicateYaml.error);
});
test('merge requires an explicit duplicate policy and preserves existing IDs for overwrite', () => {
  const doc = scenario(), imported = cloneDocument(doc, 'import');
  assert.equal(endpointKey(doc.endpoints[0]), 'POST /auth/login');
  assert.throws(() => mergeEndpoints(doc, imported, 'ask'), /重复接口/);
  assert.equal(mergeEndpoints(doc, imported, 'skip').skipped, 3);
  assert.equal(mergeEndpoints(doc, imported, 'keep').document.endpoints.length, 6);
  assert.deepEqual(mergeEndpoints(doc, imported, 'overwrite').document.endpoints.map(endpoint => endpoint.id), doc.endpoints.map(endpoint => endpoint.id));
  assert.equal(doc.endpoints.length, 3);
});
test('API implementation has no device transport or fake result generator', () => {
  const page = readFileSync(new URL('../src/pages/ApiTestPage.tsx', import.meta.url), 'utf8');
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|api\.execute|dangerouslySetInnerHTML/.test(page), false);
  assert.match(page, /生成请求计划/);
  assert.match(page, /不会发送任何请求/);
});
test('task filters operate on actual session data and sorting respects timestamps', () => {
  const tasks = [{ id: 'old', kind: '日志采集', status: 'failed', started: '2026-11-09T00:00:00Z', message: 'SSH error' }, { id: 'new', kind: '编译与发布', status: 'running', started: '2026-11-09T01:00:00Z', message: '' }];
  assert.deepEqual(filterTasks(tasks, '', '', '', 'newest').map(task => task.id), ['new', 'old']);
  assert.deepEqual(filterTasks(tasks, ' ssh ', '日志采集', 'failed', 'oldest').map(task => task.id), ['old']); assert.equal(tasks[0].id, 'old');
});

test('mandatory prerequisites run even when not individually included in batch',()=>{const doc=scenario();doc.endpoints[0].includeInBatch=false;doc.endpoints[2].dependsOnIds=[];const result=createRunPlan(doc,devices);assert.equal(result.plan?.steps[0].path,'/auth/login');assert.equal(result.plan?.steps.length,3);});
