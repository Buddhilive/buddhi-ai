import type {
  FactoryBlueprintDag,
  FactoryFileRecord,
  FactoryPrdArtifact,
  FactoryQaReportArtifact,
  FactoryTaskRecord,
} from './factory.types';

const BUDDHI_REQ_DIR_REGEX = /^\.buddhi\/(\d{3,})-[^/]+\//i;

/**
 * Returns true if the given VFS path belongs to the `.buddhi/` reference documentation folder.
 * Reference docs are stored in the project VFS & ZIP export, but excluded from app bundling and AST checks.
 */
export function isBuddhiDocPath(rawPath: string): boolean {
  const norm = rawPath.replaceAll('\\', '/').replace(/^\/+/, '').replace(/^\.\//, '');
  return norm.startsWith('.buddhi/');
}

/**
 * Converts a requirement title or brief snippet into a clean URL/folder-safe slug.
 */
export function slugifyRequirementName(raw: string, fallback = 'requirement'): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || fallback;
}

/**
 * Computes the next zero-padded requirement folder path: `.buddhi/001-<slug>`.
 * Scans existing VFS files to auto-increment the requirement number.
 */
export function computeNextRequirementFolder(
  existingFiles: readonly Pick<FactoryFileRecord, 'path'>[],
  requirementName: string,
): string {
  let maxNum = 0;
  for (const file of existingFiles) {
    const norm = file.path.replaceAll('\\', '/').replace(/^\/+/, '');
    const match = BUDDHI_REQ_DIR_REGEX.exec(norm);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const nextNum = String(maxNum + 1).padStart(3, '0');
  const slug = slugifyRequirementName(requirementName);
  return `.buddhi/${nextNum}-${slug}`;
}

export function buildBuddhiDocPath(
  requirementFolder: string,
  docName: 'prd.md' | 'architecture.md' | 'tasks.md' | 'qa-report.md' | 'docs.md',
): string {
  const cleanFolder = requirementFolder.replaceAll('\\', '/').replace(/\/+$/, '');
  return `${cleanFolder}/${docName}`;
}

export function formatPrdMarkdown(params: {
  readonly requirementFolder: string;
  readonly projectTitle: string;
  readonly prd: FactoryPrdArtifact;
  readonly researchSources?: readonly string[];
}): string {
  const lines: string[] = [
    `# PRD — ${params.projectTitle}`,
    '',
    `> Folder: \`${params.requirementFolder}\``,
    '',
    '## Goals',
    ...params.prd.goals.map((g) => `- ${g}`),
    '',
    '## User Stories',
    ...(params.prd.userStories.length > 0
      ? params.prd.userStories.map((s) => `- ${s}`)
      : ['- (None specified)']),
    '',
    '## Acceptance Criteria',
    ...params.prd.acceptanceCriteria.map((c) => `- [ ] ${c}`),
    '',
    '## Constraints',
    ...(params.prd.constraints.length > 0
      ? params.prd.constraints.map((c) => `- ${c}`)
      : ['- Fits within 8,000-token WebGPU context window per task']),
  ];

  if (params.researchSources && params.researchSources.length > 0) {
    lines.push('', '## Research Sources (Knowledge Base / OpenAlex)', ...params.researchSources.map((s) => `- ${s}`));
  }

  lines.push('');
  return lines.join('\n');
}

export function formatArchitectureMarkdown(params: {
  readonly requirementFolder: string;
  readonly projectTitle: string;
  readonly blueprint: FactoryBlueprintDag;
}): string {
  const lines: string[] = [
    `# Architecture Blueprint — ${params.projectTitle}`,
    '',
    `> Folder: \`${params.requirementFolder}\``,
    `> Verification Command: \`${params.blueprint.verificationCommand}\``,
    '',
    '## Architectural Decisions (SOLID / SRP)',
    ...(params.blueprint.decisions.length > 0
      ? params.blueprint.decisions.map((d) => `- ${d}`)
      : ['- Modules decomposed by Single-Responsibility Principle (SRP) to fit <= 8,000 token context window.']),
    '',
    '## Shared Interfaces',
    ...(params.blueprint.interfaces.length > 0
      ? params.blueprint.interfaces.map((i) => `- \`${i}\``)
      : ['- (Inferred per module)']),
    '',
    '## Topological File Plan',
    ...params.blueprint.files.map((f, idx) => {
      const deps = f.dependencies.length > 0 ? ` (deps: ${f.dependencies.join(', ')})` : '';
      const exportsText = f.exports && f.exports.length > 0 ? ` | exports: ${f.exports.join(', ')}` : '';
      return `${idx + 1}. \`${f.path}\` (${f.language}) — ${f.purpose}${deps}${exportsText}`;
    }),
    '',
  ];
  return lines.join('\n');
}

export function formatTasksMarkdown(params: {
  readonly requirementFolder: string;
  readonly projectTitle: string;
  readonly tasks: readonly FactoryTaskRecord[];
}): string {
  const lines: string[] = [
    `# Task Breakdown — ${params.projectTitle}`,
    '',
    `> Folder: \`${params.requirementFolder}\``,
    '> Each task is scoped for a single responsibility (SRP) within the 8,000-token context window.',
    '',
    '| Key | Task | Assignee | Priority | Status | Files |',
    '| --- | --- | --- | --- | --- | --- |',
    ...params.tasks.map((t) => {
      const files = t.linkedFilePaths.length > 0 ? t.linkedFilePaths.map((p) => `\`${p}\``).join(', ') : '—';
      return `| ${t.displayKey} | ${t.title.replaceAll('|', '\\|')} | ${t.assigneeRole} | ${t.priority} | ${t.status} | ${files} |`;
    }),
    '',
    '## Task Details',
    ...params.tasks.flatMap((t) => [
      `### ${t.displayKey}: ${t.title}`,
      `- **Description**: ${t.description}`,
      `- **Acceptance Criteria**: ${t.acceptanceCriteria.join('; ') || 'None'}`,
      ...(t.lastAgentNote ? [`- **Latest Note**: ${t.lastAgentNote}`] : []),
      '',
    ]),
  ];
  return lines.join('\n');
}

export function formatQaReportMarkdown(params: {
  readonly requirementFolder: string;
  readonly projectTitle: string;
  readonly report: FactoryQaReportArtifact;
}): string {
  const lines: string[] = [
    `# QA Verification Report — ${params.projectTitle}`,
    '',
    `> Folder: \`${params.requirementFolder}\``,
    `- **Status**: ${params.report.verified ? 'PASSED' : 'FAILED'} (${params.report.status})`,
    `- **Tier**: ${params.report.tier}`,
    `- **Attempts**: ${params.report.attempts}`,
    `- **Exit Code**: ${params.report.exitCode ?? 'N/A'}`,
  ];

  if (params.report.haltedReason) {
    lines.push(`- **Halted Reason**: ${params.report.haltedReason}`);
  }

  if (params.report.runtimeCheck) {
    lines.push(
      '',
      '## Runtime & Browser Preview Verification',
      `- **Rendered OK**: ${params.report.runtimeCheck.ok ? 'Yes' : 'No'}`,
      `- **Entry**: \`${params.report.runtimeCheck.entryPath ?? 'none'}\``,
    );
    if (params.report.runtimeCheck.errors.length > 0) {
      lines.push(
        '',
        '### Runtime Errors',
        ...params.report.runtimeCheck.errors.map((e) => `- ${e}`),
      );
    }
    if (params.report.runtimeCheck.consoleErrors.length > 0) {
      lines.push(
        '',
        '### Console Errors',
        ...params.report.runtimeCheck.consoleErrors.map((e) => `- ${e}`),
      );
    }
  }

  if (params.report.digest?.digest) {
    lines.push('', '## Error Digest', '```', params.report.digest.digest, '```');
  } else if (params.report.stderr.trim()) {
    lines.push('', '## Stderr', '```', params.report.stderr.slice(0, 2000), '```');
  }

  lines.push('');
  return lines.join('\n');
}
