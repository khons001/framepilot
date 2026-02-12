import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const baseUrl = process.env.CAPTURE_BASE_URL || 'http://127.0.0.1:4377';
const outDir = path.resolve(process.cwd(), 'marketing/screenshots');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const viewport = { width: 1680, height: 1050 };

const routes = [
  { name: '01-import-center', hash: '#page=import' },
  { name: '02-ai-generate', hash: '#page=generate' },
  { name: '03-batch-workbench', hash: '#page=batch' },
  { name: '04-system-config', hash: '#page=admin' }
];

async function waitForPageReady(page) {
  await page.waitForSelector('#main', { timeout: 15000 });
  await page.waitForTimeout(1200);
}

async function shot(page, filename, opts = {}) {
  const target = path.join(outDir, filename);
  await page.screenshot({ path: target, fullPage: true, ...opts });
  return target;
}

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true
});

const page = await browser.newPage({ viewport });
await fs.mkdir(outDir, { recursive: true });

const generated = [];

for (const item of routes) {
  await page.goto(`${baseUrl}/${item.hash}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitForPageReady(page);
  generated.push(await shot(page, `${item.name}.png`));
}

await page.goto(`${baseUrl}/#page=admin`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await waitForPageReady(page);

await page.click('[data-action="admin-open-config"][data-kind="generation"]');
await page.waitForSelector('.admin-config-modal', { timeout: 10000 });
await page.waitForTimeout(600);
generated.push(await shot(page, '05-config-generation-modal.png'));

await page.click('[data-action="modal-close"]');
await page.waitForTimeout(300);
await page.click('[data-action="admin-open-config"][data-kind="openai"]');
await page.waitForSelector('.admin-config-modal', { timeout: 10000 });
await page.waitForTimeout(600);
generated.push(await shot(page, '06-config-qc-modal.png'));

await browser.close();

console.log('Screenshots created:');
for (const file of generated) {
  console.log(file);
}
