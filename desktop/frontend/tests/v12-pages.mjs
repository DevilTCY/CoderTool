import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = '/mnt/e/GoProject/CoderTool/desktop/frontend';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('requestfailed', req => errors.push('failed: ' + req.url() + ' ' + req.failure()?.errorText));
const base = path.resolve(root, 'dist');
await page.route('https://logstool.test/**', async route => {
  const name = new URL(route.request().url()).pathname;
  const file = path.resolve(base, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(base + path.sep)) return route.abort();
  const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html';
  try { await route.fulfill({ body: await fs.readFile(file), contentType: type }); }
  catch { await route.abort(); }
});
await page.addInitScript(() => {
  localStorage.removeItem('codertool.api.v1');
  localStorage.setItem('logsTool.theme', 'light');
  localStorage.setItem('logsTool.scale', '100');
  const devices = [
    { id: 'edge', host: '192.0.2.10', port: 22, user: 'root', fingerprint: 'SHA256:edge' },
    { id: 'lab', host: '192.0.2.11', port: 22, user: 'root' }
  ];
  const view = {
    name: 'lab.logger.yaml', path: '/tmp/lab.logger.yaml', execDir: '/tmp/codertool', defaultName: 'lab.logger.yaml',
    files: [{ name: 'lab.logger.yaml', isDefault: true }, { name: 'app.build.yaml' }],
    outputPaths: ['/tmp/logs'],
    config: {
      outputDir: '/tmp/logs', remoteLogDir: '/var/log',
      nodes: [{ alias: 'edge', host: '192.0.2.10', port: 22, user: 'root', timezone: 'Asia/Shanghai', device: 'edge', remoteLogDir: '', logs: [{ type: 'ipplus', directory: '/var/log', patterns: ['*.log'], timestampRegex: '', timestampLayout: '' }] }]
    }
  };
  const profiles = {
    'app.build.yaml': { builder: { device: 'edge', branch: 'main', projectPath: '/srv/app', files: [{ name: 'agent', path: 'bin/agent', command: 'make', workDir: '.' }] } },
    'edge.server.yaml': { nodes: [{ device: 'edge', files: [{ name: 'agent', stage: '替换文件', path: '/opt/agent', backupPath: '/opt/backup', restart: true }] }] }
  };
  const ok = data => JSON.stringify({ ok: true, data });
  window.go = { main: { Desktop: {
    Bootstrap: async () => ok({ view, execDir: '/tmp/codertool', sshDataDir: '/tmp/codertool-ssh', capabilities: { backendVersion: 'pages-fixture', features: { buildDeploy: true, dhcpSimulation: true } } }),
    PollEvents: async () => JSON.stringify({ events: null, hasMore: false }),
    ChooseDirectory: async () => '', ChooseConfig: async () => '', PreviewDirectory: async () => [],
    Call: async raw => {
      const req = JSON.parse(raw);
      if (req.method === 'devices.list') return ok({ devices });
      if (req.method === 'devices.check') return ok([{ alias: req.params.ids?.[0] || 'edge', state: 'needs_setup' }]);
      if (req.method === 'devices.lookupTrust') return ok({ known: { fingerprint: '' } });
      if (req.method === 'profiles.list') return ok({ names: req.params.role === 'builder' ? ['app.build.yaml'] : ['edge.server.yaml'] });
      if (req.method === 'profiles.read') return ok({ profile: profiles[req.params.name] || {} });
      if (req.method === 'dhcp.interfaces') return ok({ interfaces: [{ name: '以太网', mac: '02:00:00:00:00:01', up: true, v4: ['192.0.2.8'], v6: [] }] });
      return ok({});
    }
  } } };
});

const goto = async hash => {
  await page.goto('https://logstool.test/#' + hash);
  await page.locator('h1').waitFor({ timeout: 8000 });
  assert.equal(await page.getByRole('heading', { name: '操作失败' }).count(), 0, hash);
};

try {
  await goto('/collect');
  await page.getByRole('heading', { name: '日志采集', exact: true }).waitFor();
  await page.getByText('选择日志类型与时间范围，然后开始采集。').waitFor();
  assert.equal(await page.locator('.page-header .eyebrow').count(), 0);
  assert.equal(await page.locator('.logo small').count(), 0);
  const bar = await page.locator('header.bar').evaluate(el => ({ h: el.getBoundingClientRect().height, cols: getComputedStyle(el).gridTemplateColumns.split(' ').length }));
  assert.deepEqual(bar, { h: 52, cols: 3 });
  assert.equal(await page.locator('.statusbar, .taskbar').count(), 0);
  const cap = page.locator('.act-cap');
  await cap.getByText('就绪', { exact: true }).waitFor();
  await cap.getByText('同一时间只能运行一项任务').waitFor();
  await cap.click();
  await page.getByRole('dialog', { name: '任务活动' }).getByRole('heading', { name: '执行历史' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog', { name: '任务活动' }).count(), 0);
  const railWidth = () => page.locator('.rail').evaluate(el => Math.round(el.getBoundingClientRect().width));
  assert.equal(await railWidth(), 196);
  await page.getByRole('button', { name: '收起侧边栏' }).click();
  await page.waitForFunction(() => Math.round(document.querySelector('.rail').getBoundingClientRect().width) === 60);
  assert.equal(await page.evaluate(() => localStorage.getItem('logsTool.rail')), 'min');
  await page.getByRole('button', { name: '展开侧边栏' }).click();
  await page.waitForFunction(() => Math.round(document.querySelector('.rail').getBoundingClientRect().width) === 196);
  await page.screenshot({ path: '/tmp/v12-shell-light.png', clip: { x: 0, y: 0, width: 1440, height: 260 } });
  await page.getByRole('heading', { name: '节点与日志类型' }).waitFor();
  await page.getByRole('heading', { name: '采集参数' }).waitFor();
  assert.equal(await page.getByText('尚未加入本规则').count(), 0);
  await page.getByRole('button', { name: 'ipplus', exact: true }).click();
  await page.getByText('将采集').waitFor();
  await page.getByRole('button', { name: '预览计划' }).click();
  const plan = page.getByRole('dialog', { name: '采集计划' });
  await plan.waitFor();
  await plan.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal((await page.locator('.g-logs').evaluate(el => getComputedStyle(el).gridTemplateColumns)).split(' ').length, 2);

  await goto('/build');
  await page.getByRole('heading', { name: '编译与发布', exact: true }).waitFor();
  await page.getByText('选择编译产物和发布目标，检查后开始。').waitFor();
  await page.getByText('agent').first().waitFor();
  await page.getByRole('checkbox', { name: 'agent' }).check();
  await page.getByRole('button', { name: /edge\.server\.yaml/ }).click();
  await page.getByRole('button', { name: '编译并发布…' }).waitFor();
  await page.locator('.kpi', { hasText: '编译产物' }).waitFor();
  await page.getByText('在备份目录保留最近 10 份历史副本，不提供自动回滚').waitFor();
  await page.getByText('结束占用该文件的进程，由宿主守护进程重新拉起；找不到进程不算错误').waitFor();

  await goto('/devices');
  await page.getByRole('heading', { name: '设备', exact: true }).waitFor();
  await page.getByRole('button', { name: '新增设备' }).waitFor();
  await page.getByRole('tab', { name: /连接/ }).waitFor();
  await page.getByRole('tab', { name: /引用/ }).click();
  await page.getByRole('tab', { name: /最近任务/ }).click();
  await page.getByText('这台设备还没有任务记录').waitFor();
  await page.getByRole('tab', { name: '危险操作' }).click();
  await page.getByText(/改名会让上面列出的/).waitFor();
  await page.getByRole('button', { name: /lab 192\.0\.2\.11/ }).click();
  await page.locator('.devices-v10 .sub', { hasText: '未分组' }).waitFor();
  await page.locator('.devices-v10').getByText('未安装', { exact: true }).waitFor();

  await goto('/canvas');
  assert.equal(await page.locator('.page-hd .eyebrow').evaluate(el => getComputedStyle(el).display), 'none');
  await page.getByRole('heading', { name: '画布预览', exact: true }).waitFor();
  await page.getByText('读取源码并渲染初始画面，不会执行其中的代码。').waitFor();
  await page.getByRole('button', { name: '渲染初始画面' }).waitFor();

  await goto('/api');
  assert.equal(await page.locator('.page-hd .eyebrow').evaluate(el => getComputedStyle(el).display), 'none');
  await page.getByRole('heading', { name: 'API 文档', exact: true }).waitFor();
  await page.getByText('不会发送请求').first().waitFor();
  await page.getByRole('button', { name: /基础接口/ }).waitFor();
  await page.getByRole('button', { name: /健康检查/ }).click();
  await page.getByRole('button', { name: '生成请求计划' }).click();
  await page.getByText('不会发送任何请求').waitFor();
  await page.getByRole('button', { name: /下发配置/ }).click();
  await page.getByRole('tab', { name: '前置接口' }).click();
  await page.getByRole('button', { name: /取得令牌/ }).click();
  await page.getByRole('tab', { name: '前置接口' }).click();
  await page.getByRole('checkbox', { name: /下发配置/ }).click();
  await page.getByText('不能形成循环依赖').waitFor();
  await page.getByRole('button', { name: '删除组' }).click();
  await page.getByText('至少保留一组').waitFor();
  assert.equal(await page.getByRole('button', { name: '一键测试所有接口' }).count(), 0);

  await goto('/dhcp');
  await page.getByRole('heading', { name: 'DHCP 报文模拟', exact: true }).waitFor();
  await page.locator('#page-actions .tag', { hasText: '直连发送 · 中继仅预览' }).waitFor();
  assert.equal(await page.locator('.rail .soon').count(), 0);
  assert.equal(await page.getByText('报文收发尚未接入').count(), 0);

  await goto('/settings');
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  await page.getByText('外观偏好与本机路径。').waitFor();
  await page.getByRole('heading', { name: '外观' }).waitFor();
  await page.getByRole('heading', { name: '本机路径' }).waitFor();
  await page.getByText('/tmp/codertool', { exact: true }).waitFor();
  await page.getByText('/tmp/codertool-ssh').waitFor();
  await page.getByText('pages-fixture').waitFor();
  assert.equal(await page.getByRole('heading', { name: '密钥管理' }).count(), 0);
  assert.equal(await page.getByText('跟随系统').count(), 0);
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.getByRole('button', { name: '110%', exact: true }).click();
  await page.waitForFunction(() => localStorage.getItem('logsTool.scale') === '110');
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.screenshot({ path: '/tmp/v12-shell-dark.png', clip: { x: 0, y: 0, width: 1440, height: 260 } });

  for (const width of [1440, 820]) {
    await page.setViewportSize({ width, height: 900 });
    for (const hash of ['/collect', '/build', '/devices', '/canvas', '/api', '/dhcp', '/settings']) {
      await page.goto('https://logstool.test/#' + hash);
      await page.locator('h1').waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `${hash} @ ${width}`);
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS v12 pages');
} finally {
  await browser.close();
}
