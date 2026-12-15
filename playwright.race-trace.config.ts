import base from './playwright.config';
import { defineConfig } from '@playwright/test';

/** Race investigation: same as playwright.config.ts but serves only dist (4173); no dev-export server on 4174. */
export default defineConfig({ ...base, webServer: [(base.webServer as { command: string; url: string; timeout: number }[])[0]] });
