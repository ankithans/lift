import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const shots = join(root, '.verify');
const END_OF_NOTE = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
let browser: Browser;
let page: Page;

const sent = () => page.evaluate<string[]>('window.__sent');
const last = async () => (await sent()).filter((m) => m.startsWith('md:')).at(-1) ?? '';
const shot = (name: string) => page.screenshot({ path: join(shots, `${name}.png`) });
const frames = () => page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');

beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  const file = execFileSync('node', [join(root, 'mobile/tools/editor.mjs')], { encoding: 'utf8' }).trim();
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 560 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  page = await context.newPage();
  await page.addInitScript(
    "window.__sent = []; addEventListener('message', (e) => { if (typeof e.data === 'string') window.__sent.push(e.data) })",
  );
  await page.goto(pathToFileURL(file).href);
  await page.locator('.note-doc').waitFor();
}, 60_000);

afterAll(async () => {
  await browser.close();
});

describe('the app’s note editor (the page its web view shows)', () => {
  test('says it is ready, and formats Markdown the moment it is typed', async () => {
    expect(await sent()).toContain('ready');
    const doc = page.locator('.note-doc');
    await doc.click();
    await page.keyboard.type('# Title');
    await expect.poll(() => doc.locator('h1').innerText()).toBe('Title');
    await shot('notes-10-app-heading');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item');
    await expect.poll(() => doc.locator('ul:not([data-type]) > li').innerText()).toBe('item');
    await shot('notes-11-app-bullet');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('[] task');
    await expect.poll(() => doc.locator('ul[data-type="taskList"] > li > div').innerText()).toBe('task');
    expect(await doc.locator('ul[data-type="taskList"] input[type="checkbox"]').count()).toBe(1);
    await shot('notes-12-app-task');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('> quote');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('1. first');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('**bold** then *italic* then `code` ');
    expect(await doc.locator('blockquote').innerText()).toBe('quote');
    expect(await doc.locator('ol > li').innerText()).toBe('first');
    expect(await doc.locator('strong').innerText()).toBe('bold');
    expect(await doc.locator('em').innerText()).toBe('italic');
    expect(await doc.locator('code').innerText()).toBe('code');
    expect(await doc.innerText()).not.toMatch(/[#*`>]|\[\]|^- /m);
    await shot('notes-13-app-all');
    await frames();
    expect(await last()).toBe(
      'md:# Title\n\n- item\n\n- [ ] task\n\n> quote\n\n1. first\n\n**bold** then *italic* then `code`',
    );
  });

  test('a checkbox is tapped, not typed, and the Markdown follows', async () => {
    await page.locator('ul[data-type="taskList"] input[type="checkbox"]').click();
    await frames();
    expect(await last()).toContain('- [x] task');
    await shot('notes-14-app-task-done');
  });

  test('the toolbar sits above the keyboard and formats the selection', async () => {
    await page.locator('.note-doc').click();
    expect(await page.locator('#bar').isVisible()).toBe(true);
    await page.keyboard.press(END_OF_NOTE);
    await page.keyboard.press('Enter');
    await page.locator('#bar [data-cmd="bold"]').click();
    expect(await page.locator('#bar [data-cmd="bold"]').getAttribute('aria-pressed')).toBe('true');
    await page.keyboard.type('strong words');
    await frames();
    expect(await last()).toContain('**strong words**');
    await page.locator('#bar [data-cmd="blocks"]').click();
    await page.locator('#sheet [data-block="h2"]').click();
    await frames();
    expect(await last()).toContain('## **strong words**');
    expect(await page.locator('#sheet').isHidden()).toBe(true);
  });

  test('typing / opens the blocks, and picking one turns the line into it', async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await page.locator('#sheet [data-block="checklist"]').waitFor();
    await shot('notes-15-app-slash');
    await page.locator('#sheet [data-block="checklist"]').click();
    await page.keyboard.type('picked');
    await frames();
    expect(await last()).toMatch(/- \[ \] picked$/);
  });

  test('takes a note from the app without sending it back, and reads only when told', async () => {
    const before = (await sent()).length;
    await page.evaluate("window.postMessage('set:0:## From Lift\\n\\n- [ ] one\\n- [x] two', '*')");
    await expect.poll(() => page.locator('.note-doc h2').innerText()).toBe('From Lift');
    expect(await page.locator('.note-doc input[type="checkbox"]').count()).toBe(2);
    await frames();
    expect((await sent()).slice(before).filter((m) => m.startsWith('md:'))).toEqual([]);
    await page.evaluate("window.postMessage('set:1:## From Lift\\n\\n- [ ] one\\n- [x] two', '*')");
    await expect.poll(() => page.locator('.note-doc').getAttribute('contenteditable')).toBe('false');
  });
  test('a newer copy from the app replaces a page with nothing unsent, and typing not yet sent is kept and sent', async () => {
    await page.evaluate("window.postMessage('set:0:Written on the laptop', '*')");
    await expect.poll(() => page.locator('.note-doc').innerText()).toBe('Written on the laptop');
    await page.evaluate('window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 1');
    await page.locator('.note-doc').click();
    await page.keyboard.press(END_OF_NOTE);
    await page.keyboard.type(', then the phone');
    const before = (await sent()).length;
    await page.evaluate("window.postMessage('set:0:A later copy from the laptop', '*')");
    await expect
      .poll(async () => (await sent()).slice(before).filter((m) => m.startsWith('md:')))
      .toEqual(['md:Written on the laptop, then the phone']);
    expect(await page.locator('.note-doc').innerText()).toBe('Written on the laptop, then the phone');
    await page.evaluate('window.requestAnimationFrame = window.__raf');
  });
});
