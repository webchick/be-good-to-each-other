// Builds the interactive guides: node docs/build.js
//
// Each page in docs/src becomes one self-contained file in docs/, with the real engine
// inside and snippets copied from the code as it is now. Snippets are found by the text
// they start with, so this stops with an error if that code has gone. Commit code changes
// first: the links to GitHub point at the latest commit.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(at(path), 'utf8');
const commit = execFileSync('git', ['log', '-1', '--format=%H', '--', 'server.js', 'scores.js', 'public', 'editions'], { cwd: at(''), encoding: 'utf8' }).trim();
const REPO = `https://github.com/webchick/be-good-to-each-other/blob/${commit}/`;

function find(file, start) {
  const lines = read(file).split('\n');
  const found = lines.flatMap((line, i) => (line.trim().startsWith(start) ? [i] : []));
  if (found.length !== 1) throw new Error(`${file} has ${found.length} lines starting "${start}"; a snippet needs exactly one.`);
  return [lines, found[0]];
}
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const link = (file, line, text) => `<a href="${REPO}${file}#L${line}" target="_blank" rel="noopener">${text}</a>`;

/** {{code:file|first line starts with|how many lines}} */
function snippet(file, start, count) {
  const [lines, first] = find(file, start);
  const picked = lines.slice(first, first + Number(count));
  const indent = Math.min(...picked.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  const code = picked.map((l) => escape(l.slice(indent)).replace(/((?:^|\s)(?:\/\/|\/\*\*).*)$/, '<i>$1</i>')).join('\n');
  return `<pre tabindex="0"><code>${code}</code></pre><p class="src">${link(file, first + 1, `${file}, line ${first + 1}`)}</p>`;
}

/** Shared code as one plain script: no imports or exports, so a page works straight from disk. */
const plain = (path) => read(path).replace(/^import .*?;\n/gm, '').replace(/^export default/m, 'const rules =').replace(/^export /gm, '');
const engine = ['public/engine.js', 'editions/pills/rules.js', 'editions/pills/look.js', 'public/render.js'].map(plain).join('\n');
function between(file, start, end) {
  const text = read(file), from = text.indexOf(start), to = text.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`${file} no longer has "${start}" followed by "${end}".`);
  return text.slice(from, to);
}

for (const name of readdirSync(at('docs/src')).filter((n) => n.endsWith('.html'))) {
  const page = read(`docs/src/${name}`)
    .replace('{{base}}', () => `<style>\n${read('docs/src/base.css')}${read('docs/src/guide.css')}</style>`)
    .replace(/\{\{code:(.+?)\|(.+?)\|(\d+)\}\}/g, (_, ...a) => snippet(...a))
    .replace(/\{\{ref:(.+?)\|(.+?)\|(.+?)\}\}/g, (_, file, start, text) => link(file, find(file, start)[1] + 1, text))
    .replace(/\{\{line:(.+?)\|(.+?)\}\}/g, (_, file, start) => find(file, start)[1] + 1)
    .replace('/*ENGINE*/', () => engine)
    .replace('/*SOUND*/', () => between('public/client.js', 'function tone(', '// iOS only lets') + between('public/client.js', 'const sounds = {', '/* ---------- Connection'))
    .replace('/*ROOM*/', () => between('server.js', 'class Room {', 'export async function createGameServer'))
    .replace('/*LOG*/', () => read('docs/src/round.json').replaceAll('</', '<\\/'))
    .replace('/*REPO*/', () => REPO);
  const left = page.match(/\{\{\w+:.{0,60}/);
  if (left) throw new Error(`docs/src/${name}: didn't understand ${left[0]}`);
  writeFileSync(at(`docs/${name}`), page);
  console.log(`docs/${name}`);
}
