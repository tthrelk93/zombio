import { spawnSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const generatedTestRoot = path.join(repoRoot, 'test');

async function testFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await testFiles(entryPath)));
    if (entry.isFile() && /\.test\.tsx?$/u.test(entry.name)) files.push(entryPath);
  }
  return files;
}

async function materializeBridges(sourceRoot, targetRoot) {
  for (const source of await testFiles(sourceRoot)) {
    const target = path.join(targetRoot, path.relative(sourceRoot, source));
    await mkdir(path.dirname(target), { recursive: true });
    let specifier = path.relative(path.dirname(target), source).split(path.sep).join('/');
    if (!specifier.startsWith('.')) specifier = `./${specifier}`;
    await writeFile(target, `import ${JSON.stringify(specifier)};\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
  }
}

export async function runSealedVitest() {
  try {
    await materializeBridges(
      path.join(repoRoot, 'apps/api/test/integration'),
      path.join(generatedTestRoot, 'integration'),
    );
    await materializeBridges(
      path.join(repoRoot, 'apps/api/test/validation-contract'),
      path.join(generatedTestRoot, 'validation-contract'),
    );
    const result = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--config', 'apps/api/vitest.integration.config.ts'],
      { cwd: repoRoot, env: process.env, stdio: 'inherit' },
    );
    if (result.error !== undefined) throw result.error;
    return result.status ?? 1;
  } finally {
    await rm(generatedTestRoot, { recursive: true, force: true });
  }
}
