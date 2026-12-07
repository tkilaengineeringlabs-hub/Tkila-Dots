// Isolated browser fixture: intercepts API reads; never runs or creates a real task.
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const file = path.join(
      process.cwd(),
      'dist/client',
      url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname),
    );
    const data = await fs.readFile(file);
    const mime =
      {
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.html': 'text/html',
        '.png': 'image/png',
        '.woff2': 'font/woff2',
      }[path.extname(file)] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(5182, '127.0.0.1', resolve));
process.on('exit', () => server.close());
const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--disable-gpu'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(120000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const names = ['YEVRA', 'LOBO', 'TESLA', 'ALBERT', 'CURIE', 'EDISON'];
const dots = names.map((name, i) => ({
  id: `fixture-${i}`,
  name,
  spaceId: 'fixture',
  spaceIds: ['fixture'],
  instructions: 'Visual verification fixture',
  researchAllowed: false,
  memoryAllowed: false,
  createdAt: 0,
}));
await page.route('**/api/**', async (route) => {
  const path = new URL(route.request().url()).pathname;
  const payload =
    path === '/api/state'
      ? {
          settings: {
            name: 'Fixture',
            paused: false,
            researchAllowed: false,
            memoryAllowed: false,
          },
          tasks: [],
          memories: [],
          mode: 'sample',
          configured: false,
        }
      : path === '/api/workspace'
        ? {
            spaces: [
              { id: 'fixture', name: 'Fixture', description: '', createdAt: 0 },
            ],
            dots,
            conversations: [],
            calls: [],
            setup: {
              missing: ['model'],
              model: false,
              intelligence: false,
              browser: false,
              voice: false,
              slack: 'offline',
            },
          }
        : {};
  await route.fulfill({ json: payload });
});
await page.goto('http://127.0.0.1:5182', {
  waitUntil: 'domcontentloaded',
  timeout: 120000,
});
await page.getByRole('button', { name: 'Virtual Office', exact: true }).click();
await page.getByRole('dialog', { name: 'Seleccionar oficina' }).waitFor();
await page.screenshot({
  animations: 'disabled',
  path: 'docs/virtual-office/selector.png',
});
await page
  .getByRole('button', { name: 'Classic Office Seleccionada · Entrar' })
  .click();
await page.locator('.office-canvas canvas').waitFor();
await page.waitForTimeout(1500);
await page.screenshot({
  animations: 'disabled',
  path: 'docs/virtual-office/classic-light.png',
});
await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
await page.waitForTimeout(400);
await page.screenshot({
  animations: 'disabled',
  path: 'docs/virtual-office/classic-dark.png',
});
for (const name of [
  'Cyber Office',
  'Science Lab',
  'Engineering Lab',
  'Executive Office',
  'Creative Studio',
]) {
  await page.getByRole('button', { name: 'Cambiar oficina' }).click();
  await page
    .getByRole('button', { name: `${name} Entrar a la oficina` })
    .click();
  await page.getByRole('heading', { name, exact: true }).waitFor();
}
await page.getByRole('button', { name: 'Acercar', exact: true }).click();
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
await page.getByRole('button', { name: 'Virtual Office', exact: true }).click();
await page
  .getByRole('button', { name: 'Continuar en Creative Studio' })
  .waitFor();
await fs.writeFile(
  'docs/virtual-office/browser-results.json',
  JSON.stringify(
    { fixture: true, rooms: 6, persistence: true, errors },
    null,
    2,
  ),
);
await browser.close();
await new Promise((resolve) => server.close(resolve));
if (errors.length) process.exitCode = 1;
