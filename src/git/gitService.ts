import { execFile } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  Branch,
  Commit,
  CommitDetails,
  StatusEntry,
  Tag,
} from './types';
import {
  COMMIT_FORMAT,
  COMMIT_FORMAT_STATS,
  FIELD_SEP,
  parseBlamePorcelain,
  parseBranches,
  parseCommits,
  parseCommitsWithStats,
  parseNameStatus,
  parseNumstat,
  parseStatus,
} from './gitParser';

const MAX_BUFFER = 1024 * 1024 * 128; // 128 MB – tolerate very large logs/diffs.

/** Error raised when a git invocation exits non-zero. */
export class GitError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly stderr: string,
    readonly exitCode: number,
  ) {
    super(message);
    this.name = 'GitError';
  }
}

/** Minimal subset of the built-in `vscode.git` extension API we depend on. */
interface BuiltInGitApi {
  readonly git: { readonly path: string };
  readonly repositories: { readonly rootUri: vscode.Uri }[];
  readonly onDidOpenRepository: vscode.Event<{ rootUri: vscode.Uri }>;
  readonly onDidCloseRepository: vscode.Event<{ rootUri: vscode.Uri }>;
}
interface GitExtension {
  getAPI(version: 1): BuiltInGitApi;
  readonly enabled: boolean;
  enable(): Promise<void>;
}

/**
 * Thin, promise-based wrapper around the `git` CLI scoped to a single
 * repository root. One instance exists per discovered repository.
 */
export class GitService {
  constructor(
    readonly root: string,
    private readonly gitPath: string,
  ) {}

  /** Resolves the git binary, preferring the path the built-in extension found. */
  static async locateGit(): Promise<string> {
    const api = await GitService.getBuiltInApi();
    return api?.git.path || 'git';
  }

  /** Returns the loaded built-in Git API, activating the extension if needed. */
  static async getBuiltInApi(): Promise<BuiltInGitApi | undefined> {
    const ext = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (!ext) {
      return undefined;
    }
    const exports = ext.isActive ? ext.exports : await ext.activate();
    try {
      if (!exports.enabled) {
        await exports.enable();
      }
      return exports.getAPI(1);
    } catch {
      return undefined;
    }
  }

  /**
   * Discovers repository roots for the current workspace. Uses the built-in
   * Git API when available (handles submodules/multi-root) and falls back to
   * `git rev-parse` per workspace folder.
   */
  static async discoverRepositories(gitPath: string): Promise<string[]> {
    const roots = new Set<string>();

    const api = await GitService.getBuiltInApi();
    if (api) {
      for (const repo of api.repositories) {
        roots.add(repo.rootUri.fsPath);
      }
    }

    if (roots.size === 0) {
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        try {
          const top = await GitService.revParseToplevel(gitPath, folder.uri.fsPath);
          if (top) {
            roots.add(top);
          }
        } catch {
          /* not a git repository – ignore */
        }
      }
    }
    return [...roots];
  }

  private static revParseToplevel(gitPath: string, cwd: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      execFile(
        gitPath,
        ['rev-parse', '--show-toplevel'],
        { cwd, windowsHide: true },
        (err, stdout) => {
          if (err) {
            resolve(undefined);
          } else {
            resolve(stdout.trim() || undefined);
          }
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Command execution
  // ---------------------------------------------------------------------------

  /** Runs git and resolves with stdout, rejecting with {@link GitError}. */
  run(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        this.gitPath,
        args,
        { cwd: this.root, maxBuffer: MAX_BUFFER, windowsHide: true, encoding: 'utf8' },
        (err, stdout, stderr) => {
          if (err) {
            const raw = (err as { code?: unknown }).code;
            const code = typeof raw === 'number' ? raw : 1;
            reject(new GitError(err.message, args, stderr ?? '', code));
          } else {
            resolve(stdout);
          }
        },
      );
    });
  }

  // ---------------------------------------------------------------------------
  // History & commits
  // ---------------------------------------------------------------------------

  /** Loads commits for the graph (all refs by default). */
  async getCommits(options: {
    maxCount: number;
    all?: boolean;
    file?: string;
    revisionRange?: string;
    /** Include per-commit line counts via `--numstat` (used by the graph). */
    withStats?: boolean;
  }): Promise<Commit[]> {
    const args = [
      'log',
      `--pretty=format:${options.withStats ? COMMIT_FORMAT_STATS : COMMIT_FORMAT}`,
      '--date-order',
      `--max-count=${options.maxCount}`,
    ];
    if (options.withStats) {
      args.push('--numstat');
    }
    if (options.all) {
      args.push('--all');
    }
    if (options.revisionRange) {
      args.push(options.revisionRange);
    }
    if (options.file) {
      args.push('--follow', '--', this.toRelative(options.file));
    }
    const raw = await this.run(args);
    return options.withStats ? parseCommitsWithStats(raw) : parseCommits(raw);
  }

  /** Full details for one commit, including changed files. */
  async getCommitDetails(hash: string): Promise<CommitDetails> {
    const header = await this.run([
      'show',
      '--no-patch',
      `--pretty=format:%H${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%cI${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}%D`,
      hash,
    ]);
    const [h, parents, an, ae, at, ciso, subject, body, refs] = header.split(FIELD_SEP);

    const [nameStatusRaw, numstatRaw] = await Promise.all([
      this.run(['show', '--name-status', '--pretty=format:', hash]),
      this.run(['show', '--numstat', '--pretty=format:', hash]),
    ]);

    const base = parseCommits(
      `${h}${FIELD_SEP}${parents}${FIELD_SEP}${an}${FIELD_SEP}${ae}${FIELD_SEP}${at}${FIELD_SEP}${subject}${FIELD_SEP}${refs ?? ''}`,
    )[0];

    const stats = parseNumstat(numstatRaw);
    const files = parseNameStatus(nameStatusRaw).map((f) => {
      const s = stats.get(f.path);
      return s ? { ...f, additions: s.additions, deletions: s.deletions } : f;
    });

    return {
      ...base,
      authorDateIso: ciso ?? '',
      body: (body ?? '').trim(),
      files,
    };
  }

  /** File history: commits that touched the given file. */
  async getFileHistory(filePath: string, maxCount = 200): Promise<Commit[]> {
    return this.getCommits({ maxCount, file: filePath });
  }

  /** Searches commit history by message, author, hash or touched file. */
  async searchCommits(query: {
    text?: string;
    author?: string;
    hash?: string;
    file?: string;
    maxCount?: number;
  }): Promise<Commit[]> {
    if (query.hash) {
      try {
        return [await this.getCommitDetails(query.hash)];
      } catch {
        return [];
      }
    }
    const args = [
      'log',
      `--pretty=format:${COMMIT_FORMAT}`,
      `--max-count=${query.maxCount ?? 200}`,
      '--all',
    ];
    if (query.text) {
      args.push(`--grep=${query.text}`, '-i');
    }
    if (query.author) {
      args.push(`--author=${query.author}`);
    }
    if (query.file) {
      args.push('--', this.toRelative(query.file));
    }
    return parseCommits(await this.run(args));
  }

  // ---------------------------------------------------------------------------
  // Branches, tags & status
  // ---------------------------------------------------------------------------

  async getBranches(): Promise<Branch[]> {
    const format = [
      '%(refname)',
      '%(objectname)',
      '%(upstream:short)',
      '%(upstream:track)',
      '%(HEAD)',
    ].join(FIELD_SEP);
    const raw = await this.run([
      'for-each-ref',
      `--format=${format}`,
      'refs/heads',
      'refs/remotes',
    ]);
    return parseBranches(raw);
  }

  async getCurrentBranch(): Promise<string | undefined> {
    try {
      const out = (await this.run(['symbolic-ref', '--short', 'HEAD'])).trim();
      return out || undefined;
    } catch {
      // Detached HEAD.
      return undefined;
    }
  }

  async getTags(): Promise<Tag[]> {
    const raw = await this.run([
      'for-each-ref',
      `--format=%(refname:short)${FIELD_SEP}%(objectname)`,
      'refs/tags',
    ]);
    return raw
      .split('\n')
      .map((l) => l.replace(/\r$/, ''))
      .filter(Boolean)
      .map((l) => {
        const [name, tip] = l.split(FIELD_SEP);
        return { name, tip: tip ?? '' };
      });
  }

  async getStatus(): Promise<StatusEntry[]> {
    const raw = await this.run(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    return parseStatus(raw.split('\0'));
  }

  // ---------------------------------------------------------------------------
  // Blame
  // ---------------------------------------------------------------------------

  async blameFile(filePath: string) {
    const raw = await this.run([
      'blame',
      '--line-porcelain',
      '--',
      this.toRelative(filePath),
    ]);
    return parseBlamePorcelain(raw);
  }

  // ---------------------------------------------------------------------------
  // Diff / content
  // ---------------------------------------------------------------------------

  /** Files that differ between two refs. */
  async getDiffFiles(ref1: string, ref2: string): Promise<string[]> {
    const raw = await this.run(['diff', '--name-only', '-z', `${ref1}..${ref2}`]);
    return raw.split('\0').filter(Boolean);
  }

  /** Returns the contents of `relPath` at `ref` (empty string if absent). */
  async show(ref: string, relPath: string): Promise<string> {
    try {
      return await this.run(['show', `${ref}:${relPath}`]);
    } catch {
      return '';
    }
  }

  // ---------------------------------------------------------------------------
  // Mutating actions
  // ---------------------------------------------------------------------------

  checkout(ref: string): Promise<string> {
    return this.run(['checkout', ref]);
  }

  checkoutNewBranch(name: string, startPoint?: string): Promise<string> {
    const args = ['checkout', '-b', name];
    if (startPoint) {
      args.push(startPoint);
    }
    return this.run(args);
  }

  deleteBranch(name: string, force = false): Promise<string> {
    return this.run(['branch', force ? '-D' : '-d', name]);
  }

  merge(branch: string): Promise<string> {
    return this.run(['merge', branch]);
  }

  rebase(branch: string): Promise<string> {
    return this.run(['rebase', branch]);
  }

  pull(): Promise<string> {
    return this.run(['pull', '--ff']);
  }

  push(setUpstream?: string): Promise<string> {
    if (setUpstream) {
      return this.run(['push', '--set-upstream', 'origin', setUpstream]);
    }
    return this.run(['push']);
  }

  fetch(): Promise<string> {
    return this.run(['fetch', '--all', '--prune']);
  }

  commit(message: string, all = false): Promise<string> {
    const args = ['commit', '-m', message];
    if (all) {
      args.push('--all');
    }
    return this.run(args);
  }

  stage(relPath: string): Promise<string> {
    return this.run(['add', '--', relPath]);
  }

  unstage(relPath: string): Promise<string> {
    return this.run(['reset', 'HEAD', '--', relPath]);
  }

  stash(message?: string): Promise<string> {
    const args = ['stash', 'push', '--include-untracked'];
    if (message) {
      args.push('-m', message);
    }
    return this.run(args);
  }

  stashPop(): Promise<string> {
    return this.run(['stash', 'pop']);
  }

  cherryPick(hash: string): Promise<string> {
    return this.run(['cherry-pick', hash]);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Converts an absolute path to a repo-relative, POSIX-style path. */
  toRelative(filePath: string): string {
    const rel = path.relative(this.root, filePath);
    return rel.split(path.sep).join('/');
  }
}
