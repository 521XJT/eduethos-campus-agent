import { readdirSync, existsSync, statSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const skipDirs = new Set(['.git', 'node_modules', 'runtime', '.tmp', 'coverage']);
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!skipDirs.has(entry.name)) walk(join(dir, entry.name)); }
    else if (entry.isFile()) files.push(join(dir, entry.name));
  }
}
walk(root);

let failed = 0;
const failures = [];
const codeFiles = files.filter(file => ['.js', '.mjs', '.cjs'].includes(extname(file)) && !relative(root, file).split(/[\/]/).includes('vendor'));
for (const file of codeFiles) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) { failed++; failures.push('syntax: ' + relative(root, file)); }
  // Ensure every relative static import/export resolves within this snapshot.
  const content = readFileSync(file, 'utf8');
  const specifiers = content.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g);
  for (const match of specifiers) {
    const target = resolve(dirname(file), match[1]);
    if (!existsSync(target) || !statSync(target).isFile()) { failed++; failures.push('import: ' + relative(root, file) + ' -> ' + match[1]); }
  }
}
for (const required of ['README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'package.json', '.gitignore', '.env.example', 'server/index.mjs', 'worker/documents.json']) {
  if (!existsSync(join(root, required)) || !statSync(join(root, required)).isFile()) { failed++; failures.push('missing: ' + required); }
}
const forbiddenNames = new Set(['.env', 'model.json', 'node_modules', 'runtime', '.git']);
const forbiddenExt = new Set(['.sqlite', '.sqlite3', '.db', '.log', '.pem', '.key', '.p12', '.pfx']);
for (const file of files) {
  const rel = relative(root, file);
  if (rel.split(/[\/]/).some(part => forbiddenNames.has(part))) { failed++; failures.push('forbidden: ' + rel); }
  if (forbiddenExt.has(extname(file).toLowerCase())) { failed++; failures.push('forbidden: ' + rel); }
}
if (failed) { console.error('静态检查失败:\n' + failures.join('\n')); process.exit(1); }
console.log('静态检查通过: ' + codeFiles.length + ' 个 JavaScript 文件语法与相对依赖有效, ' + files.length + ' 个文件, 未发现禁止纳入的运行/凭据文件。');
