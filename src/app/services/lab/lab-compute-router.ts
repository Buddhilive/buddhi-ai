import type {
  LabComputeAssessment,
  LabComputePreference,
  LabDatasetCandidate,
  LabSolverPreset,
} from './lab.types';

export interface LabSolverBudget {
  readonly preset: 'quick' | 'deep';
  readonly mleMaxIterations: number;
  readonly mleTopK: number;
  readonly refinementMaxRounds: number;
  readonly literatureQueries: number;
  readonly maxContextChars: number;
}

interface HeavyRule {
  readonly pattern: RegExp;
  readonly reason: string;
  readonly pkg?: string;
  readonly hardware: 'colab-cpu' | 'colab-t4-gpu' | 'colab-a100-gpu';
}

const HEAVY_COMPUTE_RULES: readonly HeavyRule[] = [
  {
    pattern: /\b(pytorch|torch|torchvision|torchaudio)\b/i,
    reason: 'Requires PyTorch (not supported in browser Pyodide WASM)',
    pkg: 'torch',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(tensorflow|keras)\b/i,
    reason: 'Requires TensorFlow/Keras (not supported in browser Pyodide WASM)',
    pkg: 'tensorflow',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(jax|flax|optax)\b/i,
    reason: 'Requires JAX/Flax accelerator runtime',
    pkg: 'jax',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(transformers|huggingface|peft|lora|qlora|bitsandbytes|accelerate|diffusers|vllm|deepspeed|timm|ultralytics)\b/i,
    reason: 'Uses Hugging Face Transformers / deep learning libraries requiring GPU compute',
    pkg: 'transformers',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(cuda|cudnn|gpu|tpu|a100|h100|v100|t4 gpu|multi-gpu)\b/i,
    reason: 'Explicitly requests GPU/TPU hardware acceleration',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(fine-?tun(?:e|ing)|pre-?train(?:ing)?|llm|vlm|vision transformer|stable diffusion|diffusion model|bert|gpt-?2|llama|mistral|gemma|resnet-?50|whisper)\b/i,
    reason: 'Training or fine-tuning deep neural models exceeds browser WASM CPU/RAM limits',
    pkg: 'torch',
    hardware: 'colab-t4-gpu',
  },
  {
    pattern: /\b(imagenet|ms-?coco|wikitext-?103|openwebtext|the pile|c4 dataset|librispeech|laion)\b/i,
    reason: 'References a large-scale benchmark dataset exceeding browser memory',
    pkg: 'datasets',
    hardware: 'colab-a100-gpu',
  },
  {
    pattern: /\bload_dataset\s*\(/i,
    reason: 'Uses Hugging Face `datasets.load_dataset()` which requires external network + disk I/O',
    pkg: 'datasets',
    hardware: 'colab-cpu',
  },
  {
    pattern: /\b(xgboost|lightgbm|catboost|optuna|ray|dask)\b/i,
    reason: 'Uses native C++/distributed ML packages unavailable in default Pyodide',
    pkg: 'xgboost',
    hardware: 'colab-cpu',
  },
];

const HARDWARE_RANK: Record<LabComputeAssessment['recommendedHardware'], number> = {
  'browser-wasm': 0,
  'colab-cpu': 1,
  'colab-t4-gpu': 2,
  'colab-a100-gpu': 3,
};

/**
 * Classifies whether a research task can run locally in Pyodide WASM or requires
 * external heavy compute (e.g., Google Colab GPU/CPU).
 */
export function assessComputeRequirements(params: {
  readonly hypothesis: string;
  readonly plan?: string;
  readonly dataPrepCode?: string;
  readonly experimentCode?: string;
  readonly datasets?: readonly LabDatasetCandidate[];
  readonly preference?: LabComputePreference;
}): LabComputeAssessment {
  const preference = params.preference ?? 'auto';
  const combined = [
    params.hypothesis,
    params.plan ?? '',
    params.dataPrepCode ?? '',
    params.experimentCode ?? '',
  ].join('\n');

  const reasons: string[] = [];
  const packages = new Set<string>(['numpy', 'scipy', 'scikit-learn', 'matplotlib', 'pandas']);
  let recommendedHardware: LabComputeAssessment['recommendedHardware'] = 'browser-wasm';

  for (const rule of HEAVY_COMPUTE_RULES) {
    if (rule.pattern.test(combined)) {
      if (!reasons.includes(rule.reason)) {
        reasons.push(rule.reason);
      }
      if (rule.pkg) {
        packages.add(rule.pkg);
      }
      if (HARDWARE_RANK[rule.hardware] > HARDWARE_RANK[recommendedHardware]) {
        recommendedHardware = rule.hardware;
      }
    }
  }

  // Also check explicit large sample/epoch counts (e.g. > 500_000 samples or > 100M params)
  if (/\b(\d+\s*(?:billion|b\s+param|million\s+(?:rows|samples|images|tokens)))\b/i.test(combined)) {
    reasons.push('Dataset or parameter scale exceeds browser WASM memory constraints');
    if (HARDWARE_RANK['colab-t4-gpu'] > HARDWARE_RANK[recommendedHardware]) {
      recommendedHardware = 'colab-t4-gpu';
    }
  }

  if (preference === 'pyodide') {
    return {
      tier: 'pyodide',
      reasons:
        reasons.length > 0
          ? ['User forced Pyodide local mode (overriding heavy-compute heuristic).', ...reasons]
          : ['Lightweight numerical/statistical workload suitable for in-browser Pyodide WASM.'],
      recommendedHardware: 'browser-wasm',
      detectedPackages: Array.from(packages),
      overriddenByUser: true,
    };
  }

  if (preference === 'heavy_external') {
    return {
      tier: 'heavy_external',
      reasons:
        reasons.length > 0
          ? reasons
          : ['User selected external heavy-compute mode (Google Colab notebook handoff).'],
      recommendedHardware:
        recommendedHardware === 'browser-wasm' ? 'colab-t4-gpu' : recommendedHardware,
      detectedPackages: Array.from(packages),
      overriddenByUser: true,
    };
  }

  if (reasons.length > 0) {
    return {
      tier: 'heavy_external',
      reasons,
      recommendedHardware,
      detectedPackages: Array.from(packages),
    };
  }

  return {
    tier: 'pyodide',
    reasons: [
      'Self-contained numerical/ML experiment compatible with browser-local Pyodide WASM ($0).',
    ],
    recommendedHardware: 'browser-wasm',
    detectedPackages: ['numpy', 'scipy', 'scikit-learn', 'matplotlib'],
  };
}

/**
 * Resolves bounded mle-solver & paper-solver iteration budgets tailored to local 2B-4B models.
 */
export function resolveSolverBudget(
  preset: LabSolverPreset,
  modelId: string,
): LabSolverBudget {
  const idLower = modelId.toLowerCase();
  const isSmallModel =
    idLower.includes('nano') || idLower.includes('e2b') || idLower.includes('1b') || idLower.includes('2b');

  const resolved: 'quick' | 'deep' =
    preset === 'auto' ? (isSmallModel ? 'quick' : 'deep') : preset;

  if (resolved === 'quick') {
    return {
      preset: 'quick',
      mleMaxIterations: 2,
      mleTopK: 2,
      refinementMaxRounds: 1,
      literatureQueries: 2,
      maxContextChars: 1400,
    };
  }

  return {
    preset: 'deep',
    mleMaxIterations: 4,
    mleTopK: 3,
    refinementMaxRounds: 2,
    literatureQueries: 3,
    maxContextChars: 2400,
  };
}
