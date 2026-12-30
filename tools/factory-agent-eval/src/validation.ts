import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Sandbox, ScriptResult } from '@vercel/agent-eval';

interface EvalValidationInput {
  readonly sandbox: Sandbox;
  readonly evalFile: string;
  readonly scripts: readonly string[];
  readonly validation: 'vitest' | 'none';
  readonly createConfig: (sandbox: Sandbox) => Promise<void>;
}

export interface EvalValidationResult {
  readonly test: ScriptResult;
  readonly scripts: Readonly<Record<string, ScriptResult>>;
}

export async function runEvalValidation(
  input: EvalValidationInput,
): Promise<EvalValidationResult> {
  const scripts: Record<string, ScriptResult> = {};
  let test: ScriptResult = { success: true, output: '' };
  if (input.validation === 'vitest') {
    await input.createConfig(input.sandbox);
    const helperFile = fileURLToPath(import.meta.resolve('@vercel/agent-eval/eval'));
    const helper = await readFile(helperFile, 'utf8');
    await input.sandbox.writeFiles({
      '__agent_eval__/eval-helper.mjs': helper,
    });
    await input.sandbox.runCommand('npm', [
      'install',
      '--no-save',
      '--no-package-lock',
      '--no-audit',
      '--no-fund',
      'vitest@^3',
    ]);
    const result = await input.sandbox.runCommand('npx', ['vitest', 'run', input.evalFile]);
    test = {
      success: result.exitCode === 0,
      output: result.stdout + result.stderr,
    };
  }
  for (const script of input.scripts) {
    const result = await input.sandbox.runCommand('npm', ['run', script]);
    scripts[script] = {
      success: result.exitCode === 0,
      output: result.stdout + result.stderr,
    };
  }
  return { test, scripts };
}

export async function createEvalVitestConfig(sandbox: Sandbox): Promise<void> {
  const evalFile = await detectEvalFile(sandbox);
  const helperPath = `${sandbox.getWorkingDirectory()}/__agent_eval__/eval-helper.mjs`;
  await sandbox.writeFiles({
    'vitest.config.ts': `
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['${evalFile}'],
    globals: false,
    testTimeout: 900000,
    hookTimeout: 900000,
    setupFiles: ['${helperPath}'],
  },
  resolve: {
    alias: { '@vercel/agent-eval/eval': '${helperPath}' },
  },
});
`,
  });
}

async function detectEvalFile(sandbox: Sandbox): Promise<string> {
  const result = await sandbox.runCommand('ls', ['-1']);
  const files = result.stdout.split('\n').map((file) => file.trim());
  if (files.includes('EVAL.tsx')) return 'EVAL.tsx';
  return 'EVAL.ts';
}
