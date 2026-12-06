#!/usr/bin/env node
// Cuts a release: bumps the version, commits, tags vX.Y.Z and pushes. The Release workflow then builds the
// installer and publishes it on GitHub Releases, where installed apps pick it up automatically.
// Usage: pnpm release <patch | minor | major | X.Y.Z>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const APP = 'apps/overlay/package.json';
const ROOT = 'package.json';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const fail = (msg) => { console.error(`release: ${msg}`); process.exit(1); };

const arg = process.argv[2];
if (!arg) fail('say which version: patch, minor, major or X.Y.Z');

const current = JSON.parse(readFileSync(APP, 'utf8')).version;
const next = bump(current, arg);
if (!next) fail(`"${arg}" is not patch, minor, major or a version like 1.2.3`);
if (compare(next, current) <= 0) fail(`${next} is not newer than ${current}`);

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('releases are cut from main');
if (git('status', '--porcelain')) fail('commit or stash your changes first');
git('fetch', '--quiet', 'origin', 'main', '--tags');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) fail('main is not in sync with origin/main (pull or push first)');
const tag = `v${next}`;
if (git('tag', '--list', tag)) fail(`tag ${tag} already exists`);

for (const file of [APP, ROOT]) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.version = next;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}
git('add', APP, ROOT);
git('commit', '--quiet', '-m', `chore(release): ${tag}`);
git('tag', '--annotate', tag, '-m', `PoE2 Crafter ${next}`);
git('push', '--atomic', 'origin', 'main', tag);
console.log(`Released ${tag}: https://github.com/adrien2431/poe2-crafter/actions/workflows/release.yml`);

function bump(v, how) {
  const [ma, mi, pa] = v.split('.').map(Number);
  if (how === 'major') return `${ma + 1}.0.0`;
  if (how === 'minor') return `${ma}.${mi + 1}.0`;
  if (how === 'patch') return `${ma}.${mi}.${pa + 1}`;
  return /^\d+\.\d+\.\d+$/.test(how) ? how : null;
}
function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
