export type VfsNodeKind = 'file' | 'directory' | 'symlink';

export interface WebContainerStat {
  readonly ino: number;
  readonly kind: VfsNodeKind;
  readonly size: number;
  readonly mode: number;
  readonly mtime_ms: number;
  readonly ctime_ms: number;
}

export interface WebContainerDirEntry {
  readonly name: string;
  readonly kind: VfsNodeKind;
}

export interface WebContainerFileInput {
  readonly path: string;
  readonly content: string;
}

export interface WebContainerExecChunk {
  readonly stream: 'stdout' | 'stderr';
  readonly data: string;
}

export interface WebContainerExecOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onChunk?: (chunk: WebContainerExecChunk) => void;
}

export interface WebContainerExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
}

export interface WebContainerNpmInstallResult {
  readonly installedPackages: readonly string[];
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly durationMs: number;
  readonly warnings: readonly string[];
}

export type WebContainerStatus = 'idle' | 'booting' | 'ready' | 'installing' | 'running' | 'error';

export type WebContainerWorkerRequest =
  | { readonly id: number; readonly type: 'boot'; readonly payload: { readonly projectId: string } }
  | {
      readonly id: number;
      readonly type: 'syncFiles';
      readonly payload: {
        readonly projectId: string;
        readonly files: readonly WebContainerFileInput[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'exec';
      readonly payload: {
        readonly projectId: string;
        readonly command: string;
        readonly cwd?: string;
        readonly env?: Readonly<Record<string, string>>;
        readonly timeoutMs?: number;
      };
    }
  | {
      readonly id: number;
      readonly type: 'npmInstall';
      readonly payload: {
        readonly projectId: string;
        readonly packages?: readonly string[];
      };
    }
  | {
      readonly id: number;
      readonly type: 'snapshotWorkspace';
      readonly payload: { readonly projectId: string };
    }
  | { readonly id: number; readonly type: 'dispose' };

export type WebContainerWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string }
  | {
      readonly id: number;
      readonly type: 'chunk';
      readonly stream: 'stdout' | 'stderr';
      readonly data: string;
    };
