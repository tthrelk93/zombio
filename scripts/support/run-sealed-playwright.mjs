import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const generatedTestDirectory = fileURLToPath(new URL('../../apps/admin/test/e2e', import.meta.url));

export async function runSealedPlaywright() {
  await mkdir(generatedTestDirectory, { recursive: true });
  try {
    await writeFile(
      `${generatedTestDirectory}/vertical-slice.spec.ts`,
      await readFile(new URL('../../tests/e2e/vertical-slice.spec.ts', import.meta.url), 'utf8'),
      { encoding: 'utf8', flag: 'wx' },
    );
    const result = spawnSync(
      'pnpm',
      ['exec', 'playwright', 'test', '--config', 'apps/admin/playwright.config.ts'],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
        },
        stdio: 'inherit',
      },
    );
    if (result.error !== undefined) throw result.error;
    return result.status ?? 1;
  } finally {
    await rm(generatedTestDirectory, { recursive: true, force: true });
  }
}
