import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const base = path.resolve('dist');
await page.route('https://logstool.test/**', async route => {
  const name = new URL(route.request().url()).pathname;
  const file = path.resolve(base, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(base + path.sep)) return route.abort();
  const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
  await route.fulfill({ body: await fs.readFile(file), contentType: type });
});
await page.addInitScript(() => {
  const storedDevices = localStorage.getItem('test.devices');
  const devices = storedDevices ? JSON.parse(storedDevices) : [
    { id: 'lab', host: '192.0.2.10', port: 22, user: 'root', fingerprint: 'SHA256:lab-fingerprint' },
    { id: 'edge', host: '192.0.2.11', port: 22, user: 'root', fingerprint: 'SHA256:edge-fingerprint' }
  ];
  const view = { name: 'lab.logger.yaml', path: '/tmp/logstool-settings/lab.logger.yaml', execDir: '/tmp/logstool-settings', defaultName: 'lab.logger.yaml', files: [], config: { remoteLogDir: '/var/log', nodes: [] }, outputPaths: [] };
  window.testCalls = [];
  const ok = data => JSON.stringify({ ok: true, data });
  window.go = { main: { Desktop: {
    Bootstrap: async () => ok({ view, execDir: view.execDir, sshDataDir: '/tmp/logstool-settings-ssh', capabilities: { backendVersion: 'settings-fixture', features: {} } }),
    PollEvents: async () => JSON.stringify({ events: null, hasMore: false }),
    ChooseDirectory: async () => '',
    ChooseConfig: async () => '',
    Call: async raw => {
      const req = JSON.parse(raw);
      window.testCalls.push(req);
      if (req.method === 'devices.list') return ok({ devices });
      if (req.method === 'devices.save') {
        devices.splice(0, devices.length, ...req.params.devices.map(device => ({ ...device })));
        localStorage.setItem('test.devices', JSON.stringify(devices));
        return ok({ devices });
      }
      return ok({});
    }
  } } };
});

try {
  await page.goto('https://logstool.test/#/settings');
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  await page.getByText('外观偏好与本机路径。').waitFor();
  assert.equal(await page.getByRole('heading', { name: '密钥管理', exact: true }).count(), 0);
  assert.equal(await page.getByRole('radio', { name: '跟随系统', exact: true }).count(), 0);
  assert.equal(await page.getByRole('list', { name: '主机指纹' }).count(), 0);
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
  await page.getByRole('heading', { name: '本机路径', exact: true }).waitFor();
  await page.getByText('/tmp/logstool-settings', { exact: true }).waitFor();
  await page.getByText('/tmp/logstool-settings-ssh').waitFor();
  await page.getByText('settings-fixture').waitFor();
  await page.getByText('只读。').waitFor();

  await page.getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('button', { name: '110%', exact: true }).click();
  assert.equal(await page.evaluate(() => window.testCalls.filter(call => call.method === 'devices.save').length), 0);

  await page.reload();
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '深色', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('logsTool.theme')), 'dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await page.getByRole('button', { name: '110%', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('logsTool.scale')), '110');
  assert.equal(await page.getByRole('heading', { name: '密钥管理', exact: true }).count(), 0);

  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: width === 1024 ? 680 : 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `settings overflow at ${width}`);
  }
  await page.screenshot({ path: path.join(os.tmpdir(), 'logstool-settings.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log('PASS settings appearance, paths, theme and scale');
} finally {
  await browser.close();
}
