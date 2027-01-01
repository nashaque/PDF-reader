// Gathers the licences of everything shipped inside the app, for a release.
//   node scripts/third-party-notices.mjs THIRD-PARTY-NOTICES.txt
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const LICENCE = /^(licen[cs]e|copying|notice)/i;

/** Every licence file in a package, including those beside bundled fonts and decoders. */
function licences(dir, deep) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return deep && name !== 'node_modules' ? licences(path, deep) : [];
    return LICENCE.test(name) ? [path] : [];
  });
}

const npm = run('npm', ['ls', '--omit=dev', '--all', '--parseable'])
  .trim()
  .split('\n')
  .slice(1)
  .map((dir) => {
    const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return { name, version, license, files: licences(dir, true), dir };
  });

const metadata = JSON.parse(
  run('cargo', ['metadata', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc', '--manifest-path', 'src-tauri/Cargo.toml']),
);
const used = new Set(metadata.resolve.nodes.map((n) => n.id));
const crates = metadata.packages
  .filter((p) => used.has(p.id) && p.name !== 'fast-reader')
  .map((p) => ({ name: p.name, version: p.version, license: p.license, dir: dirname(p.manifest_path), files: licences(dirname(p.manifest_path), false) }));

const entries = [...npm, ...crates].sort((a, b) => a.name.localeCompare(b.name));
// Many packages carry the same text, which is printed once with all their names.
const texts = new Map();
for (const entry of entries) {
  for (const file of entry.files) {
    const text = readFileSync(file, 'utf8').trim();
    if (!texts.has(text)) texts.set(text, []);
    texts.get(text).push(`${entry.name} ${entry.version} (${basename(file)})`);
  }
}

const rule = '\n' + '='.repeat(72) + '\n';
writeFileSync(
  process.argv[2],
  'Fast Reader includes the following third-party software.\n\n' +
    entries.map((e) => `${e.name} ${e.version}: ${e.license ?? 'see text below'}`).join('\n') +
    [...texts].map(([text, names]) => `${rule}${names.join('\n')}${rule}\n${text}\n`).join(''),
);
console.log(`${entries.length} packages, ${texts.size} distinct licence texts`);
