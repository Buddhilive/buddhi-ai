import { basename } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  collectLocalFiles,
  createSandbox,
  splitTestFiles,
  type Agent,
  type AgentRunOptions,
  type AgentRunResult,
  type ScriptResult,
} from '@vercel/agent-eval';
import { runBrowserFactory } from './browser-driver.js';
import { createEvalVitestConfig, runEvalValidation } from './validation.js';

const FACTORY_DEFAULT_MODEL_ID = 'litert-gemma-4-e4b-it';
const FACTORY_API_KEY_ENV = 'BUDDHI_FACTORY_API_KEY';

export function createFactoryAgent(): Agent {
  return {
    name: 'buddhi-factory',
    displayName: 'BuddhiAI Software Factory',
    run: runFactoryAgent,
    getApiKeyEnvVar: () => FACTORY_API_KEY_ENV,
    getDefaultModel: () => FACTORY_DEFAULT_MODEL_ID,
    definition: {
      name: 'buddhi-factory',
      displayName: 'BuddhiAI Software Factory',
      defaultModel: FACTORY_DEFAULT_MODEL_ID,
      o11yAgentName: 'buddhi-factory',
      runnerPath: fileURLToPath(new URL('./dummy-runner.mjs', import.meta.url)),
      bundledSkillsControl: 'not-applicable',
      supportsCrossAgentJudge: false,
      getApiKeyEnvVar: () => FACTORY_API_KEY_ENV,
      install: () => [],
      configFiles: () => [],
      authEnv: () => ({}),
    },
  };
}

async function runFactoryAgent(
  fixturePath: string,
  options: AgentRunOptions,
): Promise<AgentRunResult> {
  const startedAt = Date.now();
  const modelId = options.model ?? FACTORY_DEFAULT_MODEL_ID;
  const guidance =
    typeof options.agentOptions?.guidance === 'string'
      ? options.agentOptions.guidance
      : 'factory';
  let sandbox: Awaited<ReturnType<typeof createSandbox>>;

  try {
    sandbox = await createSandbox({
      backend: options.sandbox,
      timeout: options.timeout,
      runtime: 'node24',
    });
    const localFiles = await collectLocalFiles(fixturePath);
    const { workspaceFiles } = splitTestFiles(localFiles);
    await sandbox.uploadFiles(workspaceFiles);

    if (options.setup) {
      await options.setup(sandbox);
    }

    const visibleFiles = Object.fromEntries(
      workspaceFiles.map((file) => [
        file.path,
        typeof file.content === 'string' ? file.content : file.content.toString('utf8'),
      ]),
    );
    const browserResult = await runBrowserFactory({
      evalName: basename(fixturePath),
      prompt: options.prompt,
      visibleFiles,
      modelId,
      guidance,
      timeoutMs: options.timeout,
      signal: options.signal,
    });

    const generatedFiles = Object.fromEntries(
      Object.entries(browserResult.files).map(([path, content]) => [
        path,
        Buffer.from(content, 'utf8'),
      ]),
    );
    await sandbox.writeFiles(browserResult.files);

    const evalFile = (await fileExists(fixturePath, 'EVAL.tsx')) ? 'EVAL.tsx' : 'EVAL.ts';
    const evalContent = await readFile(`${fixturePath}/${evalFile}`, 'utf8');
    await sandbox.writeFiles({ [evalFile]: evalContent });

    const validation = await runEvalValidation({
      sandbox,
      evalFile,
      scripts: options.scripts ?? [],
      validation: options.validation ?? 'vitest',
      createConfig: createEvalVitestConfig,
    });

    const testResult: ScriptResult = validation.test;
    const scriptsResults: Record<string, ScriptResult> = validation.scripts;
    return {
      success: true,
      output: browserResult.output,
      error: undefined,
      duration: Date.now() - startedAt,
      testResult,
      scriptsResults,
      generatedFiles,
      observedModel: modelId,
    };
  } catch (error) {
    return {
      success: false,
      output: error instanceof Error ? error.message : String(error),
      error: error instanceof Error ? error.message : String(error),
      duration: Date.now() - startedAt,
    };
  }
}

async function fileExists(fixturePath: string, fileName: string): Promise<boolean> {
  try {
    await readFile(`${fixturePath}/${fileName}`, 'utf8');
    return true;
  } catch {
    return false;
  }
}
