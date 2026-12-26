// Drive the web app (src/) the way a person does, against Lift's real backend in memory
// (mobile/server.ts), with screenshots and the browser console as evidence. The first command starts
// a session (the stand-in, Vite, a headless Chromium) that later commands reuse; `stop` ends it.
// Every command prints one JSON object and exits 1 when it fails.
//
//   node tools/verify-web.mjs help
//   node tools/verify-web.mjs signin && node tools/verify-web.mjs open /train
//   node tools/verify-web.mjs tap "Start" && node tools/verify-web.mjs shot workout
//   node tools/verify-web.mjs run tools/web-smoke.json --fresh     (the gate's web smoke)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, openSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.verify');

const HELP = {
  start: ['start [--size 390x844]', 'Start a session: the stand-in, Vite and Chromium. Other commands start one too.'],
  stop: ['stop', 'Stop the session and only the processes it started.'],
  status: ['status', 'Is a session running, on which ports, with which PIDs.'],
  signin: ['signin [name]', 'Sign in through /signin as <name>@example.com (default tester), a test person.'],
  open: ['open <route>', 'Go to a route, e.g. / or /train, and wait until the page settles.'],
  tap: ['tap <text|testid>', 'Click the element with that data-testid, else the button, link or text with that name.'],
  type: ['type <label> <text>', 'Fill the field with that label or placeholder.'],
  keys: [
    'keys <label> <text>',
    'Type into the field with that label key by key, at its end; a line break in <text> presses Enter. For editors that format as you type.',
  ],
  see: ['see <text>', 'Wait until the page shows that text (up to 10 s), e.g. see Saved.'],
  shown: ['shown <text|testid>', 'Fail unless that element is on screen.'],
  hidden: ['hidden <text|testid>', 'Fail if that element is on screen.'],
  text: ['text', "The page's visible text, to read a screen without a screenshot."],
  shot: ['shot <name> [full]', 'Save what the screen shows to .verify/<name>.png; full: the whole page.'],
  console: ['console', 'Console errors and warnings (and uncaught page errors) since the session started.'],
  statement: ['statement', 'Choose the synthetic Axis CSV in Money’s statement importer.'],
  seed: [
    'seed program|workout|money-approval [name]',
    'Give the test person a program, a finished workout or simulated bank approval via /test/*.',
  ],
  agent: [
    'agent <tool> [json args] [agent name]',
    'Run an MCP tool as an AI agent (default "Claude") for the test person, via /test/agent: it lands in Activity.',
  ],
  run: [
    'run <script.json> [--fresh]',
    'Run {"steps": [["open", "/"], ["shot", "today"], …]}; fails on a failed step or a console error. ' +
      '--fresh refuses a running session and starts (and stops) its own.',
  ],
};
const OPTIONS =
  'Options: --port <n> (the stand-in; Vite is n+1; default $VERIFY_WEB_PORT or 3220), --size WxH (start only).';

function usage(cmd) {
  if (cmd && HELP[cmd]) return `node tools/verify-web.mjs ${HELP[cmd][0]}\n  ${HELP[cmd][1]}\n${OPTIONS}`;
  return [
    'node tools/verify-web.mjs <command> [args] [options]',
    '',
    ...Object.values(HELP).map(([u, d]) => `  ${u.padEnd(30)} ${d}`),
    '',
    OPTIONS,
    'Output: one JSON object per command. Screenshots and logs go to .verify/ (gitignored).',
  ].join('\n');
}

function parse(argv) {
  const args = [];
  const opts = { port: Number(process.env.VERIFY_WEB_PORT ?? 3220), size: '390x844', fresh: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--size') opts.size = argv[++i];
    else if (a === '--fresh') opts.fresh = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else args.push(a);
  }
  return { cmd: args[0], args: args.slice(1), opts };
}

const sessionFile = (port) => join(out, `session-${port}.json`);
const readSession = (port) =>
  existsSync(sessionFile(port)) ? JSON.parse(readFileSync(sessionFile(port), 'utf8')) : null;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
};
const print = (value) => console.log(JSON.stringify(value, null, 2));

async function until(what, check, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${what}.`);
    await delay(100);
  }
}
const reachable = (url) =>
  fetch(url).then(
    (r) => r.ok,
    () => false,
  );

// The client side: every command but `serve` talks to the session's control server.

/** The session on this port, started if there is none. A `run` owns the one it starts: stopped midway, it stops it. */
async function ensureSession(opts, owned = false) {
  const session = readSession(opts.port);
  if (session && alive(session.pids.daemon)) return { session, started: false };
  if (session) {
    stopRecorded(session);
    rmSync(sessionFile(opts.port));
  }
  mkdirSync(out, { recursive: true });
  const log = openSync(join(out, `session-${opts.port}.log`), 'w');
  const daemon = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), 'serve', '--port', String(opts.port), '--size', opts.size],
    { cwd: root, detached: true, stdio: ['ignore', log, log] },
  );
  daemon.unref();
  if (owned)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
      process.once(signal, () => {
        if (alive(daemon.pid)) process.kill(-daemon.pid, 'SIGTERM');
        rmSync(sessionFile(opts.port), { force: true });
        process.exit(1);
      });
  const ready = await until(
    'the session to start (see .verify/session-<port>.log)',
    () => {
      if (!alive(daemon.pid)) throw new Error(`The session failed to start: see .verify/session-${opts.port}.log`);
      return readSession(opts.port);
    },
    180_000,
  );
  return { session: ready, started: true };
}

async function send(session, cmd, args) {
  const r = await fetch(`http://127.0.0.1:${session.control}/`, {
    method: 'POST',
    body: JSON.stringify({ cmd, args }),
  });
  return r.json();
}

function stopRecorded(session) {
  const stopped = [];
  for (const pid of [session.pids.daemon, session.pids.browser]) {
    if (pid && alive(pid)) {
      process.kill(-pid, 'SIGTERM');
      stopped.push(pid);
    }
  }
  return stopped;
}

async function stop(opts) {
  const session = readSession(opts.port);
  if (!session) return { ok: true, cmd: 'stop', running: false };
  let stopped;
  if (alive(session.pids.daemon)) {
    const asked = await send(session, 'stop', []).then(
      () => true,
      () => false,
    );
    const gone =
      asked &&
      (await until('the session to exit', () => !alive(session.pids.daemon), 10_000).then(
        () => true,
        () => false,
      ));
    stopped = gone ? Object.values(session.pids).filter(Boolean) : stopRecorded(session);
  } else stopped = stopRecorded(session);
  rmSync(sessionFile(opts.port), { force: true });
  return { ok: true, cmd: 'stop', stopped };
}

async function runScript(file, opts) {
  const script = JSON.parse(readFileSync(resolve(file), 'utf8'));
  if (opts.fresh && readSession(opts.port) && alive(readSession(opts.port).pids.daemon)) {
    return {
      ok: false,
      cmd: 'run',
      error: `A session is running on port ${opts.port}: stop it, or run with another --port.`,
    };
  }
  const { session, started } = await ensureSession(opts, true);
  const steps = [];
  let ok = true;
  try {
    for (const step of script.steps) {
      const [cmd, ...args] = Array.isArray(step) ? step : [];
      const result =
        typeof cmd === 'string'
          ? await send(session, cmd, args.map(String))
          : { ok: false, cmd: 'step', args: [], error: `Not a step: ${JSON.stringify(step)}` };
      steps.push(result);
      if (!result.ok || result.errors?.length) {
        ok = false;
        steps.push(await send(session, 'shot', ['failed']));
        break;
      }
    }
  } catch (e) {
    ok = false;
    steps.push({ ok: false, cmd: 'step', args: [], error: String(e.message ?? e) });
  } finally {
    if (started) await stop(opts);
  }
  const failed = steps.find((s) => !s.ok || s.errors?.length);
  return {
    ok,
    cmd: 'run',
    script: file,
    shots: steps.filter((s) => s.path).map((s) => s.path),
    ...(failed ? { failed } : {}),
    steps: steps.map((s) => `${s.ok && !s.errors?.length ? 'ok' : 'FAIL'} ${s.cmd} ${s.args?.join(' ') ?? ''}`.trim()),
  };
}

// The session itself (`serve`, started detached by the first command): owns the processes and the page.

async function serve(opts) {
  const { chromium } = await import('playwright');
  const backendPort = opts.port;
  const webPort = opts.port + 1;
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  const web = `http://127.0.0.1:${webPort}`;

  const backend = spawn('bun', ['server.ts'], {
    cwd: join(root, 'mobile'),
    env: { ...process.env, PORT: String(backendPort) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  process.on('exit', () => backend.kill('SIGTERM'));
  await until(`the stand-in on ${backendUrl}`, () => reachable(backendUrl), 60_000);

  process.env.VITE_CONVEX_URL = backendUrl;
  process.env.VITE_CONVEX_SITE_URL = backendUrl;
  process.env.VITE_MCP_URL = `${backendUrl}/mcp`;
  const { createServer: vite } = await import('vite');
  const server = await vite({
    root,
    configFile: join(root, 'vite.config.ts'),
    logLevel: 'warn',
    clearScreen: false,
    server: {
      host: '127.0.0.1',
      port: webPort,
      strictPort: true,
      fs: { allow: [root, realpathSync(join(root, 'node_modules'))] },
    },
  });
  await server.listen();

  const browserServer = await chromium.launchServer();
  const browser = await chromium.connect(browserServer.wsEndpoint());
  const [width, height] = opts.size.split('x').map(Number);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    window.__lastChange = performance.now();
    const ticking = (node) => (node instanceof Element ? node : node.parentElement)?.closest('[data-ticking]');
    new MutationObserver((changes) => {
      if (changes.some((c) => !ticking(c.target))) window.__lastChange = performance.now();
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
  const page = await context.newPage();

  const local = (url) => url.startsWith(web) || url.startsWith(backendUrl);
  const streams = (r) => r.resourceType() === 'eventsource' || r.url().includes('/__tsd/');
  const log = [];
  let seen = 0;
  // The account `signin` last signed in as; null once anything else may have changed it (any visit
  // to /signin, or a command that names signing out), so `signin` then starts from a clean session.
  let signedInAs = null;
  let inSignin = false;
  page.on('framenavigated', (f) => {
    if (!inSignin && f === page.mainFrame() && new URL(f.url()).pathname === '/signin') signedInAs = null;
  });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') {
      const at = m.location();
      log.push({ type: m.type(), text: m.text(), at: at.url ? `${at.url}:${at.lineNumber}` : undefined });
    }
  });
  page.on('pageerror', (e) => log.push({ type: 'pageerror', text: String(e.stack ?? e.message) }));
  page.on('crash', () => log.push({ type: 'pageerror', text: 'the page crashed' }));
  page.on('requestfailed', (r) => {
    if (!local(r.url()) || streams(r) || r.failure()?.errorText === 'net::ERR_ABORTED') return;
    log.push({ type: 'error', text: `request failed: ${r.url()} (${r.failure()?.errorText})` });
  });

  const pending = new Set();
  let settled = () => {};
  const update = () => pending.size === 0 && settled();
  const sockets = new Map();
  const drop = (keys) => {
    for (const key of keys) pending.delete(key);
    keys.clear();
  };
  page.on('websocket', (ws) => {
    if (!ws.url().startsWith(`ws://127.0.0.1:${backendPort}/`)) return;
    for (const earlier of sockets.values()) drop(earlier);
    const mine = new Set();
    sockets.set(ws, mine);
    const wait = (key) => {
      mine.add(key);
      pending.add(key);
    };
    const answer = (key) => {
      mine.delete(key);
      pending.delete(key);
    };
    ws.on('framesent', ({ payload }) => {
      if (sockets.get(ws) !== mine) return;
      const m = JSON.parse(String(payload));
      if (m.type === 'ModifyQuerySet') wait(`q${m.newVersion}`);
      if (m.type === 'Mutation' || m.type === 'Action') wait(`r${m.requestId}`);
    });
    ws.on('framereceived', ({ payload }) => {
      const m = JSON.parse(String(payload));
      if (m.type === 'Transition') {
        for (const key of [...mine]) if (key[0] === 'q' && Number(key.slice(1)) <= m.endVersion.querySet) answer(key);
      }
      if (m.type === 'MutationResponse' || m.type === 'ActionResponse') answer(`r${m.requestId}`);
      update();
    });
    ws.on('close', () => {
      drop(mine);
      sockets.delete(ws);
      update();
    });
  });

  page.on('request', (r) => local(r.url()) && !streams(r) && pending.add(r));
  for (const event of ['requestfinished', 'requestfailed'])
    page.on(event, (r) => {
      pending.delete(r);
      update();
    });

  /** Settled: every request, query and write the page made is answered, and the DOM has been still for 300 ms. */
  async function settle() {
    const end = Date.now() + 15_000;
    for (;;) {
      const left = end - Date.now();
      if (pending.size) {
        await Promise.race([
          new Promise((done) => (settled = done)),
          delay(Math.max(left, 0)).then(() => {
            const what = [...pending].map((p) => (typeof p === 'string' ? p : p.url()));
            throw new Error(`Still waiting after 15 s for: ${what.join(', ')}`);
          }),
        ]);
      }
      await page.waitForFunction(() => performance.now() - window.__lastChange > 300, null, {
        polling: 100,
        timeout: Math.max(end - Date.now(), 1),
      });
      if (!pending.size) return;
    }
  }

  /** The first visible match, trying a test id, then exact names, then partial ones, in that order. */
  const target = (what) =>
    until(
      `something to tap named ${JSON.stringify(what)}`,
      async () => {
        for (const candidate of [
          page.getByTestId(what),
          page.getByRole('button', { name: what, exact: true }),
          page.getByRole('link', { name: what, exact: true }),
          page.getByRole('tab', { name: what, exact: true }),
          page.getByRole('checkbox', { name: what, exact: true }),
          page.getByText(what, { exact: true }),
          page.getByRole('button', { name: what }),
          page.getByRole('link', { name: what }),
        ]) {
          const visible = candidate.filter({ visible: true }).first();
          if (await visible.count()) return visible;
        }
        return null;
      },
      5_000,
    );

  async function test(path, name, body = {}) {
    const r = await fetch(`${backendUrl}/test/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${name}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await r.json();
    if (!r.ok) throw new Error(`/test/${path}: ${json.error}`);
    return json;
  }

  const commands = {
    async signin(name = 'tester') {
      inSignin = true;
      try {
        if (signedInAs !== name) {
          await context.clearCookies();
          await page.goto(web);
          await page.evaluate(() => localStorage.clear());
          signedInAs = null;
        }
        await page.goto(`${web}/signin`);
        await settle();
        if (new URL(page.url()).pathname === '/signin') {
          await (await target('Continue with email')).click();
          await page.getByPlaceholder('Email').fill(`${name}@example.com`);
          await page.getByPlaceholder('Password').fill('stand-in-password');
          await page.getByRole('button', { name: 'Sign in', exact: true }).click();
          await page.waitForURL((u) => u.pathname !== '/signin', { timeout: 10_000 });
        }
        await settle();
        signedInAs = name;
        return { person: `${name}@example.com` };
      } finally {
        inSignin = false;
      }
    },
    async open(route) {
      if (!route) throw new Error('open <route>, e.g. open /train');
      await page.goto(new URL(route, web).href);
      await settle();
      return {};
    },
    async tap(what) {
      if (!what) throw new Error('tap <text|testid>');
      await (await target(what)).click({ timeout: 5_000 });
      await settle();
      return {};
    },
    async type(label, text) {
      if (!label || text === undefined) throw new Error('type <label> <text>');
      await page.getByLabel(label).or(page.getByPlaceholder(label)).first().fill(text, { timeout: 5_000 });
      await settle();
      return {};
    },
    async keys(label, text) {
      if (!label || text === undefined) throw new Error('keys <label> <text>');
      const exact = page.getByTestId(label).or(page.getByLabel(label, { exact: true }));
      const loose = page.getByLabel(label).or(page.getByPlaceholder(label));
      await until(`a field named "${label}"`, async () => (await exact.count()) + (await loose.count()), 5_000);
      const field = ((await exact.count()) ? exact : loose).first();
      await field.focus({ timeout: 5_000 });
      await page.keyboard.press('ControlOrMeta+End');
      for (const [i, line] of text.split('\n').entries()) {
        if (i > 0) await page.keyboard.press('Enter');
        await page.keyboard.type(line, { delay: 2 });
      }
      await settle();
      return {};
    },
    async see(text) {
      if (!text) throw new Error('see <text>');
      await page.getByText(text).first().waitFor({ state: 'visible', timeout: 10_000 });
      await settle();
      return {};
    },
    async shown(what) {
      if (!what) throw new Error('shown <text|testid>');
      await settle();
      const el = page
        .getByTestId(what)
        .or(page.getByText(what, { exact: true }))
        .first();
      if (!(await el.isVisible())) throw new Error(`"${what}" is not on screen.`);
      return {};
    },
    async hidden(what) {
      if (!what) throw new Error('hidden <text|testid>');
      await settle();
      const el = page
        .getByTestId(what)
        .or(page.getByText(what, { exact: true }))
        .first();
      if (await el.isVisible()) throw new Error(`"${what}" is on screen.`);
      return {};
    },
    async text() {
      await settle();
      return { text: (await page.locator('body').innerText()).replace(/\n{2,}/g, '\n').slice(0, 8000) };
    },
    async shot(name, full) {
      if (!name || !/^[\w.-]+$/.test(name)) throw new Error('shot <name>, letters, digits, - _ . only');
      const path = join(out, `${name}.png`);
      await settle();
      await page.screenshot({ path, fullPage: full === 'full' });
      return { path };
    },
    async console() {
      return {
        errors: log.filter((l) => l.type !== 'warning'),
        warnings: log.filter((l) => l.type === 'warning'),
      };
    },
    async agent(tool, json = '{}', agent = 'Claude') {
      if (!tool) throw new Error('agent <tool> [json args] [agent name]');
      return await test('agent', 'tester', { tool, args: JSON.parse(json), agent });
    },
    async statement() {
      await page.getByTestId('money-file-input').setInputFiles(join(root, 'mobile/fixtures/money-axis.csv'));
      await settle();
      return {};
    },
    async seed(what, name = 'tester') {
      if (what === 'program' || what === 'money-approval') return test(what, name);
      if (what !== 'workout') throw new Error('seed program|workout|money-approval [name]');
      const { value: found } = await test('call', name, {
        path: 'library:search',
        kind: 'query',
        args: { group: 'Chest' },
      });
      const exercise = found.find((e) => e.tracking === 'weight_reps');
      const day = Date.now() - 86_400_000;
      await test('call', name, {
        path: 'workouts:log',
        args: {
          workout: {
            title: 'Seeded workout',
            startedAt: day,
            finishedAt: day + 3_600_000,
            exercises: [
              {
                exerciseId: exercise._id,
                sets: [60, 62.5, 65].map((weightKg) => ({ weightKg, reps: 8, rir: 2 })),
              },
            ],
          },
        },
      });
      return { workout: 'Seeded workout', exercise: exercise.name };
    },
  };

  let busy = Promise.resolve();
  const control = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { cmd, args } = JSON.parse(body);
      busy = busy.then(async () => {
        let result;
        if (cmd === 'stop') {
          result = { ok: true, cmd };
          res.end(JSON.stringify(result));
          await shutdown();
          return;
        }
        try {
          if (!commands[cmd]) throw new Error(`Unknown command ${cmd}. Run: node tools/verify-web.mjs help`);
          if (cmd !== 'signin' && /sign ?out|\/signin/i.test(JSON.stringify(args ?? []))) signedInAs = null;
          const value = await commands[cmd](...args);
          const errors = log.slice(seen).filter((l) => l.type !== 'warning');
          result = { ok: true, cmd, args, url: page.url(), errors, ...value };
        } catch (e) {
          result = { ok: false, cmd, args, url: page.url(), error: String(e.message ?? e).split('\n')[0] };
          result.errors = log.slice(seen).filter((l) => l.type !== 'warning');
        }
        seen = log.length;
        res.end(JSON.stringify(result));
      });
    });
  });
  await new Promise((done) => control.listen(0, '127.0.0.1', done));

  let down = false;
  async function shutdown() {
    if (down) return;
    down = true;
    control.close();
    await browser.close();
    await browserServer.close();
    await server.close();
    backend.kill('SIGTERM');
    rmSync(sessionFile(opts.port), { force: true });
    process.exit(0);
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  writeFileSync(
    sessionFile(opts.port),
    JSON.stringify(
      {
        control: control.address().port,
        backend: backendUrl,
        web,
        pids: { daemon: process.pid, backend: backend.pid, browser: browserServer.process().pid },
        startedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}

const { cmd, args, opts } = parse(process.argv.slice(2));
if (!cmd || cmd === 'help' || opts.help) {
  console.log(usage(cmd === 'help' ? args[0] : cmd));
  process.exit(0);
}
if (cmd === 'serve') {
  await serve(opts);
} else {
  const result = await client(cmd, args, opts).catch((e) => ({ ok: false, cmd, error: String(e.message ?? e) }));
  print(result);
  process.exit(result.ok ? 0 : 1);
}

async function client(cmd, args, opts) {
  if (cmd === 'stop') return stop(opts);
  if (cmd === 'status') {
    const session = readSession(opts.port);
    return { ok: true, cmd, running: Boolean(session && alive(session.pids.daemon)), ...session };
  }
  if (cmd === 'run') return args[0] ? runScript(args[0], opts) : { ok: false, cmd, error: usage('run') };
  if (cmd === 'start') {
    const { session, started } = await ensureSession(opts);
    return { ok: true, cmd, started, ...session };
  }
  if (!HELP[cmd]) return { ok: false, cmd, error: `Unknown command ${cmd}.\n${usage()}` };
  const { session } = await ensureSession(opts);
  return send(session, cmd, args);
}
