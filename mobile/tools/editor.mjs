import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const icon = (d) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  task: icon(
    '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  ),
  bullet: icon(
    '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  ),
  quote: icon('<path d="M17 5H3"/><path d="M21 12H8"/><path d="M21 19H8"/><path d="M3 12v7"/>'),
  undo: icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>'),
  done: icon('<path d="m6 9 6 6 6-6"/>'),
};
const tool = (cmd, label, face) => `<button type="button" data-cmd="${cmd}" aria-label="${label}">${face}</button>`;

export function buildEditor(app) {
  const notes = join(app, '../src/components/notes');
  const work = mkdtempSync(join(tmpdir(), 'lift-editor-'));
  let script;
  try {
    execFileSync(
      'bun',
      [
        'build',
        join(notes, 'embed.ts'),
        '--minify',
        '--target=browser',
        '--format=iife',
        '--define',
        'process.env.NODE_ENV="production"',
        '--outfile',
        join(work, 'embed.js'),
      ],
      { stdio: 'pipe' },
    );
    script = readFileSync(join(work, 'embed.js'), 'utf8').replaceAll('</script', '<\\/script');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const shared = readFileSync(join(app, '../src/styles.css'), 'utf8').match(/^ {2}\.note-doc[^{}]*\{[^{}]*\}/gm);
  if (!shared || shared.length < 20) throw new Error('editor: src/styles.css no longer has the .note-doc rules');
  const css = `${readFileSync(join(notes, 'embed.css'), 'utf8')}\n${shared.join('\n')}`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<title>Note</title>
<style>${css}</style>
</head>
<body>
<div id="doc"></div>
<div id="sheet" role="listbox" aria-label="Blocks" hidden><div id="blocks"></div></div>
<div id="bar" role="toolbar" aria-label="Formatting">
${tool('blocks', 'Block type', 'Aa')}
${tool('bold', 'Bold', 'B')}
${tool('italic', 'Italic', '<i>I</i>')}
${tool('task', 'Checklist', ICONS.task)}
${tool('bullet', 'Bulleted list', ICONS.bullet)}
${tool('quote', 'Quote', ICONS.quote)}
${tool('undo', 'Undo', ICONS.undo)}
<span class="gap"></span>
${tool('done', 'Hide keyboard', ICONS.done)}
</div>
<script>${script}</script>
</body>
</html>
`;
  const out = join(app, 'assets/note-editor/index.html');
  if (existsSync(out) && readFileSync(out, 'utf8') === html) return out;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(buildEditor(join(dirname(fileURLToPath(import.meta.url)), '..')));
}
