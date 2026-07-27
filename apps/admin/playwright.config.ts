import { defineConfig } from '@playwright/test';

export const CHROME_EXECUTABLE_PATH =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' as const;

export default defineConfig({
  testDir: './test/e2e',
  use: {
    browserName: 'chromium',
    launchOptions: {
      executablePath: CHROME_EXECUTABLE_PATH,
    },
  },
});
