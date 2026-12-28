import { describe, expect, it } from 'vitest';
import { assessComputeRequirements, resolveSolverBudget } from './lab-compute-router';

describe('lab-compute-router', () => {
  it('routes lightweight numerical/scikit-learn experiments to Pyodide', () => {
    const res = assessComputeRequirements({
      hypothesis: 'Compare L1 vs L2 regularization on noisy synthetic linear regression.',
      plan: 'Use numpy and scikit-learn Ridge and Lasso with 5-fold CV and Matplotlib plots.',
    });
    expect(res.tier).toBe('pyodide');
    expect(res.recommendedHardware).toBe('browser-wasm');
  });

  it('routes PyTorch / GPU / Transformers workloads to heavy_external (Colab handoff)', () => {
    const res = assessComputeRequirements({
      hypothesis: 'Fine-tune a BERT transformer with LoRA on sentiment classification using PyTorch GPU.',
    });
    expect(res.tier).toBe('heavy_external');
    expect(res.recommendedHardware).toBe('colab-t4-gpu');
    expect(res.detectedPackages).toContain('torch');
    expect(res.detectedPackages).toContain('transformers');
    expect(res.reasons.length).toBeGreaterThan(0);
  });

  it('respects explicit user preference overrides', () => {
    const forcedLocal = assessComputeRequirements({
      hypothesis: 'Fine-tune PyTorch ResNet-50 on ImageNet',
      preference: 'pyodide',
    });
    expect(forcedLocal.tier).toBe('pyodide');
    expect(forcedLocal.overriddenByUser).toBe(true);

    const forcedColab = assessComputeRequirements({
      hypothesis: 'Compare mean vs median on synthetic Gaussian samples',
      preference: 'heavy_external',
    });
    expect(forcedColab.tier).toBe('heavy_external');
    expect(forcedColab.overriddenByUser).toBe(true);
  });

  it('adapts solver budgets to small vs larger local models', () => {
    const quick = resolveSolverBudget('auto', 'litert-gemma-4-e2b-it');
    expect(quick.preset).toBe('quick');
    expect(quick.mleMaxIterations).toBe(2);
    expect(quick.refinementMaxRounds).toBe(1);

    const deep = resolveSolverBudget('auto', 'litert-gemma-4-e4b-it');
    expect(deep.preset).toBe('deep');
    expect(deep.mleMaxIterations).toBe(4);
    expect(deep.refinementMaxRounds).toBe(2);
  });
});
