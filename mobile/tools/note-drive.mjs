import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(app, '../.verify');
const [backend, web] = [3210, Number(process.env.NOTE_DRIVE_PORT ?? 3372)];
const started = [
  spawn('bun', ['server.ts'], { cwd: app, env: { ...process.env, PORT: String(backend) }, stdio: 'ignore' }),
  spawn('bun', ['exact.mjs', 'serve', '--port', String(web)], { cwd: app, stdio: 'ignore' }),
];
const must = (ok, what) => {
  if (!ok) throw new Error(`note drive: ${what}`);
  console.log(`ok ${what}`);
};
const lift = async (path, body = {}) => {
  const r = await fetch(`http://127.0.0.1:${backend}${path}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ann', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
};
const up = (url) =>
  fetch(url).then(
    () => true,
    () => false,
  );

let browser;
try {
  mkdirSync(shots, { recursive: true });
  for (
    let i = 0;
    i < 120 && !((await up(`http://127.0.0.1:${web}/`)) && (await up(`http://127.0.0.1:${backend}/`)));
    i++
  )
    await new Promise((r) => setTimeout(r, 500));
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const page = await context.newPage();
  context.on('page', (p) => p !== page && p.close().catch(() => {}));
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  await page.goto(`http://127.0.0.1:${web}/`);
  await page.getByTestId('sign-in').click({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await lift('/test/program');
  await lift('/test/approve');
  await page.getByTestId('today-notes-new').click({ timeout: 30_000 });
  await page.getByTestId('note-title').fill('Trip to Kyoto');
  const frame = page.frameLocator('iframe');
  const doc = frame.locator('.note-doc');
  await doc.click({ timeout: 15_000 });
  await page.keyboard.type('# Title');
  must((await doc.locator('h1').innerText()) === 'Title', '"# Title" is a heading as it is typed');
  await shot('notes-20-app-heading');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- item');
  must((await doc.locator('ul:not([data-type]) > li').innerText()) === 'item', '"- item" is a bullet');
  await shot('notes-21-app-bullet');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[] task');
  must((await frame.locator('input[type="checkbox"]').count()) === 1, '"[] task" is a checkbox');
  await shot('notes-22-app-task');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second task');
  await frame.locator('input[type="checkbox"]').first().click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('**bold** and *italic* and `code` ');
  must(!/[#*`]|\[\]/.test(await doc.innerText()), 'no Markdown marker is left on the page');
  await page.waitForTimeout(1800);
  must((await page.getByTestId('note-status').innerText()) === 'Saved', 'the note saved itself');
  must(await doc.evaluate(() => document.hasFocus()), 'the editor kept the keyboard through the first save');
  await page.keyboard.type('and on');
  must((await doc.innerText()).trim().endsWith('and on'), 'typing carries on after the save');
  await shot('notes-23-app-editor');
  await page.waitForTimeout(1500);
  const [note] = (await lift('/test/call', { path: 'notes:list', kind: 'query', args: {} })).value;
  must(
    note.title === 'Trip to Kyoto' && note.tasksDone === 1 && note.tasksTotal === 2,
    'Lift has the note, 1 of 2 tasks done',
  );
  const full = (await lift('/test/call', { path: 'notes:get', kind: 'query', args: { id: note._id } })).value;
  must(
    full.body === '# Title\n\n- item\n\n- [x] task\n- [ ] second task\n\n**bold** and *italic* and `code` and on',
    'what Lift stores is Markdown',
  );
  await page.getByTestId('back').click();
  await page.waitForTimeout(1200);
  await page.getByTestId('today-notes-search').click();
  await page.waitForTimeout(1500);
  await shot('notes-24-app-list');
  await page.getByTestId('notes-row-0-0').click();
  await page.waitForTimeout(2000);
  must((await doc.locator('h1').innerText()) === 'Title', 'the note reopens formatted');
  must((await frame.locator('li[data-checked="true"]').count()) === 1, 'with its box still checked');
  await shot('notes-25-app-reopened');
  await lift('/test/call', {
    path: 'notes:update',
    kind: 'mutation',
    args: { id: note._id, title: 'Trip to Nara', body: '# Changed on the laptop\n\n- [ ] new task' },
  });
  await page.waitForTimeout(2000);
  must(
    (await doc.locator('h1').innerText()) === 'Changed on the laptop',
    'an untouched note follows a change made on another device, in the live editor',
  );
  must((await page.getByTestId('note-title').inputValue()) === 'Trip to Nara', 'and so does its title');
  await shot('notes-26-app-remote-change');
  await doc.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' typed here');
  await lift('/test/call', {
    path: 'notes:update',
    kind: 'mutation',
    args: { id: note._id, title: 'Trip to Nara', body: 'A copy that must not replace unsaved typing' },
  });
  await page.waitForTimeout(2500);
  must((await doc.innerText()).includes('typed here'), 'unsaved typing is never replaced by a server copy');
  const kept = (await lift('/test/call', { path: 'notes:get', kind: 'query', args: { id: note._id } })).value;
  must(
    kept.body.startsWith('# Changed on the laptop') && kept.body.endsWith('typed here'),
    'and it is what Lift ends up with',
  );
} finally {
  await browser?.close();
  for (const p of started) p.kill();
}
