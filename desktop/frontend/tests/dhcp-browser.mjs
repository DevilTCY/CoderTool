import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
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
  const devices = [{ id: 'dhcp-a', host: '192.0.2.21', port: 22, user: 'root', fingerprint: 'SHA256:a' }];
  const view = { name: 'lab.logger.yaml', path: '/tmp/lab.logger.yaml', execDir: '/tmp', defaultName: 'lab.logger.yaml', files: [], config: { remoteLogDir: '/var/log', nodes: [] }, outputPaths: [] };
  window.testCalls = [];
  let polls = 0;
  const ok = data => JSON.stringify({ ok: true, data });
  const results = plan => plan.clients.flatMap((c, ci) => c.steps.map((s, si) => {
    const lost = ci === 1;
    return {
      seq: ci * 10 + si + 1, client: ci, step: si, ip: c.ip, mac: c.mac, msg: s.msg, expect: s.expect,
      status: lost ? (si === 0 ? 'timeout' : 'skipped') : 'pass', actual: lost ? '无响应' : s.expect,
      detail: lost ? (si === 0 ? '设备抓包没有看到这包请求：报文没有到达服务端。' : '前面的步骤没有拿到 OFFER.yiaddr，这一步无法构造。') : '本机收到，来自 192.0.2.21:67',
      dest: '广播 255.255.255.255:67', xid: '0x0a0b0c0' + ci, attempts: lost && si === 0 ? 3 : 1, rttMs: 4, at: '10:00:00.000',
      reply: lost ? undefined : { kind: s.expect, summary: 'yiaddr ' + c.ip, from: '192.0.2.21:67', via: si === 1 ? 'capture' : 'local', opts: [{ code: 53, name: '消息类型', text: s.expect, hex: '02' }, { code: 51, name: '租期', text: '3600 秒', hex: '00000e10' }] }
    };
  }));
  window.go = { main: { Desktop: {
    Bootstrap: async () => ok({ view, execDir: view.execDir, sshDataDir: '/tmp/ssh', capabilities: { backendVersion: 'dhcp-fixture', features: { dhcpSimulation: true } } }),
    PollEvents: async () => JSON.stringify({ events: null, hasMore: false }),
    ChooseDirectory: async () => '', ChooseConfig: async () => '', PreviewDirectory: async () => [],
    Call: async raw => {
      const req = JSON.parse(raw);
      window.testCalls.push(req);
      const { method, params } = req;
      switch (method) {
        case 'devices.list': return ok({ devices });
        case 'dhcp.interfaces': return ok({ interfaces: [{ name: '以太网', index: 3, mac: 'aa:bb:cc:00:00:01', up: true, v4: ['192.0.2.50/24'], v6: ['fe80::a8bb:ccff:fe00:1/64'] }] });
        case 'dhcp.start': window.dhcpPlan = params; polls = 0; return ok({ taskId: 'dhcp-run', warnings: ['RENEW、INFORM 等单播报文的响应发往 ciaddr（租约地址）。'] });
        case 'dhcp.status': {
          polls++;
          const all = results(window.dhcpPlan);
          const finished = polls > 1;
          return ok({
            taskId: 'dhcp-run', status: finished ? 'succeeded' : 'running', message: finished ? '完成 8 步：符合预期 6，不符 0，超时 1，跳过 1，出错 0' : '',
            seq: finished ? 99 : 5, results: finished ? all : all.slice(0, 2),
            logs: [{ seq: 1, at: '10:00:00.000', level: 'info', text: '本机绑定 192.0.2.50:68，4 个客户端，每个 2 步。' }, { seq: 2, at: '10:00:03.000', level: 'warn', text: '#2 192.0.2.2 DISCOVER 超时' }],
            summary: finished ? { total: 8, pass: 6, fail: 0, timeout: 1, skipped: 1, error: 0, cancelled: 0, hints: ['选择目标设备并开启「设备抓包」，可以区分请求没送到、服务端没回、还是响应回不到本机。'] } : null, elapsed: 3200
          });
        }
        case 'dhcp.cancel': return ok({ accepted: true });
        default: return ok({ view });
      }
    }
  } } };
});

try {
  await page.goto('https://logstool.test/#/dhcp');
  await page.locator('#dhcp-pv .dh-route').waitFor();
  assert.equal(await page.locator('#page-actions .tag').textContent(), '直连发送 · 中继仅预览');
  await page.getByLabel('发送接口').selectOption('以太网');
  await page.getByRole('button', { name: '中继', exact: false }).first().waitFor();
  // A relay draft cannot be sent: the button is disabled and the reason is shown.
  await page.getByRole('button', { name: '三层中继', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: /^发送/ }).isDisabled(), true);
  await page.getByRole('button', { name: '直连', exact: true }).click();
  await page.getByLabel('在目标设备上抓包观察服务端（SSH 执行 tcpdump，需要 root）').check();
  await page.getByRole('button', { name: /^发送 8 步/ }).click();
  await page.locator('#dhcp-run').getByText('已完成').waitFor();
  const plan = await page.evaluate(() => window.dhcpPlan);
  assert.equal(plan.protocol, 'ipv4');
  assert.equal(plan.iface, '以太网');
  assert.equal(plan.capture, true);
  assert.equal(plan.device, 'dhcp-a');
  assert.equal(plan.server, '192.0.2.21');
  assert.equal(plan.clients.length, 4);
  assert.deepEqual(plan.clients[0].steps[1].packet.opts.find(o => o.code === 54), { code: 54, ph: 'OFFER.Server-ID' });
  assert.equal(await page.locator('#dhcp-run .tag.warn', { hasText: '超时 1' }).count(), 1);
  assert.equal(await page.locator('#dhcp-run .tag', { hasText: '跳过 1' }).count(), 1);
  assert.equal(await page.locator('#dhcp-run table.dh-run .tag.info', { hasText: '抓包' }).count(), 3);
  assert.ok(await page.locator('#dhcp-run').getByText('单播报文的响应发往 ciaddr', { exact: false }).count() > 0);
  await page.locator('#dhcp-run table.dh-run tr', { hasText: '超时' }).first().click();
  await page.locator('#dhcp-run .dh-ov').getByText('设备抓包没有看到这包请求', { exact: false }).waitFor();
  await page.locator('#dhcp-run table.dh-run tr', { hasText: '超时' }).first().click();
  await page.locator('#dhcp-run table.dh-run tr', { hasText: '192.0.2.1' }).first().click();
  await page.locator('#dhcp-run .dh-ov').getByText('3600 秒').waitFor();
  await page.screenshot({ path: process.env.DHCP_SHOT || '/tmp/dhcp-run.png', fullPage: false });
  await page.locator('#dhcp-run').getByLabel('只看异常').check();
  assert.equal(await page.locator('#dhcp-run table.dh-run tbody tr').count(), 2);
  // Results survive switching tabs; the preview is still available.
  await page.getByRole('tab', { name: '报文预览' }).click();
  await page.locator('#dhcp-pv .dh-route').waitFor();
  await page.getByRole('tab', { name: /执行结果 · 8\/8/ }).click();
  assert.equal(await page.locator('#dhcp-run table.dh-run tbody tr').count(), 2);
  // IPv6 direct needs an interface with a link-local address.
  await page.getByRole('button', { name: 'IPv6', exact: true }).click();
  await page.getByLabel('发送接口').selectOption('');
  assert.equal(await page.getByRole('button', { name: /^发送/ }).isDisabled(), true);
  await page.getByLabel('发送接口').selectOption('以太网');
  assert.equal(await page.getByRole('button', { name: /^发送/ }).isDisabled(), false);
  for (const size of [{ width: 1024, height: 680 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `dhcp @ ${size.width}`);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: DHCP interface pick, relay block, run plan payload, capture flag, polling, result tags, detail, issue filter and IPv6 interface rule');
} finally {
  await browser.close();
}
