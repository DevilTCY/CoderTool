import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchKnownData } from '../src/features/search.ts';

const pages = [{ label: 'API 测试', route: '/api' }];
const devices = [{ id: 'master', host: 'HOST.example', port: 22, user: 'root' }];
const files = [{ name: 'Daily.log.yaml', isDefault: true, active: false }];
const tasks = [{ id: 'task-123', kind: '日志采集', status: 'failed', started: '', message: 'SSH failed' }];
test('search normalizes whitespace and case and retains stable navigation targets', () => {
  assert.equal(searchKnownData(' api ', pages, devices, files, tasks)[0].route, '/api');
  assert.deepEqual(searchKnownData(' host.EXAMPLE ', pages, devices, files, tasks)[0].target, { kind: 'device', id: 'master' });
  assert.deepEqual(searchKnownData(' daily ', pages, devices, files, tasks)[0].target, { kind: 'config', id: 'Daily.log.yaml' });
  assert.deepEqual(searchKnownData('task-123', pages, devices, files, tasks)[0].target, { kind: 'task', id: 'task-123' });
});
test('search groups actual records and never invents missing records', () => {
  assert.deepEqual(searchKnownData('   ', pages, devices, files, tasks), []);
  assert.deepEqual(searchKnownData('missing', pages, devices, files, tasks), []);
  assert.deepEqual(searchKnownData('master', pages, [], files, tasks), []);
  assert.equal(searchKnownData('yaml', pages, devices, files, tasks)[0].group, '配置');
  assert.equal(searchKnownData('failed', pages, devices, files, tasks)[0].group, '本次会话任务');
});

test('API documents and unsaved interface metadata retain exact search targets',()=>{const result=searchKnownData('health',pages,[],[],[],[],[{id:'doc|health',label:'Health',detail:'GET /health'}]);assert.equal(result[0].group,'API 接口');assert.deepEqual(result[0].target,{kind:'api',id:'doc|health'});});

test('keyboard result order matches the visible task then API groups',()=>{const result=searchKnownData('SSH',pages,devices,files,tasks,[],[{id:'doc|check',label:'SSH check',detail:'GET /ssh'}]);assert.deepEqual(result.map(item=>item.group),['本次会话任务','API 接口']);});
