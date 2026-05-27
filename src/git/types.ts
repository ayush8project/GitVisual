/**
 * Shared, strongly-typed domain models used across the GitVisual extension.
 * These mirror the structured output produced by {@link GitParser}.
 */

export interface CommitRef {
  /** Raw ref name as reported by git (e.g. `refs/heads/main`, `tag: v1.0`). */
  readonly name: string;
  readonly type: 'head' | 'localBranch' | 'remoteBranch' | 'tag';
  /** Whether this ref is the currently checked-out HEAD. */
  readonly isHead: boolean;
}

export interface Commit {
  readonly hash: string;
  readonly shortHash: string;
  /** Parent hashes; more than one indicates a merge commit. */
  readonly parents: readonly string[];
  readonly authorName: string;
  readonly authorEmail: string;
  /** Author timestamp in milliseconds since the epoch. */
  readonly authorDate: number;
  readonly subject: string;
  /** Refs (branches/tags/HEAD) that point at this commit. */
  readonly refs: readonly CommitRef[];
  /** Total lines added across the commit (only populated for the graph view). */
  readonly additions?: number;
  /** Total lines deleted across the commit (only populated for the graph view). */
  readonly deletions?: number;
}

export interface ChangedFile {
  /** Git status code: A (added), M (modified), D (deleted), R (renamed)… */
  readonly status: string;
  readonly path: string;
  /** Original path for renames/copies, otherwise undefined. */
  readonly oldPath?: string;
  /** Lines added (from `git show --numstat`); undefined for binary files. */
  readonly additions?: number;
  /** Lines deleted (from `git show --numstat`); undefined for binary files. */
  readonly deletions?: number;
}

export interface CommitDetails extends Commit {
  readonly authorDateIso: string;
  /** Full multi-line commit message body. */
  readonly body: string;
  readonly files: readonly ChangedFile[];
}

export interface Branch {
  readonly name: string;
  readonly isCurrent: boolean;
  readonly isRemote: boolean;
  /** Configured upstream, e.g. `origin/main`. */
  readonly upstream?: string;
  readonly ahead: number;
  readonly behind: number;
  /** Tip commit hash. */
  readonly tip: string;
}

export interface Tag {
  readonly name: string;
  readonly tip: string;
}

export type WorkingTreeGroup = 'staged' | 'unstaged' | 'untracked' | 'conflict';

export interface StatusEntry {
  readonly path: string;
  readonly group: WorkingTreeGroup;
  /** Two-character porcelain status code, e.g. ` M`, `A `, `??`. */
  readonly code: string;
}

export interface BlameLine {
  readonly hash: string;
  readonly authorName: string;
  readonly authorEmail: string;
  readonly authorTime: number;
  readonly summary: string;
  /** 1-based final line number in the current file. */
  readonly line: number;
}

/** A reference that can be checked out / compared (branch, tag, or commit). */
export interface RefQuickPickItem {
  readonly label: string;
  readonly detail?: string;
  readonly ref: string;
}
