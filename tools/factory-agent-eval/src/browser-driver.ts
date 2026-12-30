import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

interface FactoryEvalBridge {
  importFixture(input: {
    readonly evalName: string;
    readonly prompt: string;
    readonly visibleFiles: Readonly<Record<string, string>>;
    readonly modelId?: string;
    readonly guidance?: string;
  }): Promise<string>;
  runFactory(projectId: string): Promise<void>;
  exportFiles(projectId: string): Promise<Readonly<Record<string, string>>>;
}

interface BrowserFactoryInput {
  readonly evalName: string;
  readonly prompt: string;
  readonly visibleFiles: Readonly<Record<string, string>>;
  readonly modelId: string;
  readonly guidance: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

interface BrowserFactoryResult {
  readonly files: Readonly<Record<string, string>>;
  readonly output: string;
}

const ROOT_DIR = fileURLToPath(new URL('../../../', import.meta.url));
const APP_URL = 'http://localhost:3000/app/factory';
let serverProcess: ReturnType<typeof spawn> | undefined;

export async function runBrowserFactory(
  input: BrowserFactoryInput,
): Promise<BrowserFactoryResult> {
  await ensureServer();
  const browser = await chromium.launch({
    headless: process.env.BUDDHI_FACTORY_HEADLESS !== 'false',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
    ],
  });
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const abortPromise = input.signal
    ? new Promise<never>((_, reject) => {
        input.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Factory eval aborted.', 'AbortError')),
          { once: true },
        );
      })
    : undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`Factory eval timed out after ${input.timeoutMs} ms.`)),
      input.timeoutMs,
    );
  });
  const runPromise = runWithBrowser(browser, input);

  try {
    return await Promise.race(
      [runPromise, timeoutPromise, abortPromise].filter(
        (value): value is Promise<BrowserFactoryResult> => !!value,
      ),
    );
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    await browser.close().catch(() => undefined);
  }
}

async function runWithBrowser(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  input: BrowserFactoryInput,
): Promise<BrowserFactoryResult> {
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForFunction(
    () =>
      !!(
        window as Window & {
          __BUDDHI_FACTORY_EVAL__?: FactoryEvalBridge;
        }
      ).__BUDDHI_FACTORY_EVAL__,
    undefined,
    { timeout: 30_000 },
  );

  const projectId = await page.evaluate(
    async ({ evalName, prompt, visibleFiles, modelId, guidance }) => {
      const bridge = (
        window as Window & {
          __BUDDHI_FACTORY_EVAL__?: FactoryEvalBridge;
        }
      ).__BUDDHI_FACTORY_EVAL__;
      if (!bridge) throw new Error('Factory eval bridge was not initialized.');
      return bridge.importFixture({
        evalName,
        prompt,
        visibleFiles,
        modelId,
        guidance,
      });
    },
    input,
  );
  await page.evaluate(
    async ({ projectId }) => {
      const bridge = (
        window as Window & {
          __BUDDHI_FACTORY_EVAL__?: FactoryEvalBridge;
        }
      ).__BUDDHI_FACTORY_EVAL__;
      if (!bridge) throw new Error('Factory eval bridge was not initialized.');
      await bridge.runFactory(projectId);
    },
    { projectId },
  );
  const files = await page.evaluate(
    async ({ projectId }) => {
      const bridge = (
        window as Window & {
          __BUDDHI_FACTORY_EVAL__?: FactoryEvalBridge;
        }
      ).__BUDDHI_FACTORY_EVAL__;
      if (!bridge) throw new Error('Factory eval bridge was not initialized.');
      return bridge.exportFiles(projectId);
    },
    { projectId },
  );
  return {
    files,
    output: `BuddhiAI Software Factory completed ${input.evalName}.`,
  };
}

async function ensureServer(): Promise<void> {
  if (await isServerReady()) return;
  serverProcess = spawn('pnpm', ['dev'], {
    cwd: ROOT_DIR,
    shell: true,
    stdio: 'ignore',
  });
  serverProcess.unref();
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (await isServerReady()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for the Angular Software Factory dev server.');
}

async function isServerReady(): Promise<boolean> {
  try {
    const response = await fetch(APP_URL);
    return response.ok;
  } catch {
    return false;
  }
}
