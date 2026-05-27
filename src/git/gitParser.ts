import {
  BlameLine,
  Branch,
  ChangedFile,
  Commit,
  CommitRef,
  StatusEntry,
  WorkingTreeGroup,
} from './types';

/**
 * Low-level, dependency-free parsers that turn raw `git` stdout into the
 * structured models declared in {@link ./types}.  All field/record separators
 * are non-printing ASCII control characters so they can never collide with
 * real commit content.
 */

/** Unit separator (0x1F) – delimits fields within one record. */
export const FIELD_SEP = '\x1f';
/** Record separator (0x1E) – delimits commits. */
export const RECORD_SEP = '\x1e';

/**
 * Pretty format passed to `git log`. Field order must stay in sync with
 * {@link parseCommits}.
 */
export const COMMIT_FORMAT =
  `%H${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%s${FIELD_SEP}%D${RECORD_SEP}`;

export function parseCommits(raw: string): Commit[] {
  const commits: Commit[] = [];
  for (const record of raw.split(RECORD_SEP)) {
    const line = record.replace(/^\r?\n/, '').trim();
    if (!line) {
      continue;
    }
    const [hash, parents, authorName, authorEmail, authorTime, subject, refs] =
      line.split(FIELD_SEP);
    if (!hash) {
      continue;
    }
    commits.push({
      hash,
      shortHash: hash.slice(0, 7),
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      authorName: authorName ?? '',
      authorEmail: authorEmail ?? '',
      authorDate: Number(authorTime) * 1000,
      subject: subject ?? '',
      refs: parseRefDecoration(refs ?? ''),
    });
  }
  return commits;
}

/**
 * Pretty format for `git log --numstat`. Each commit is prefixed with a record
 * separator so the trailing numstat lines (which have no marker of their own)
 * can be associated with the commit that precedes them. Field order matches
 * {@link COMMIT_FORMAT} minus the trailing record separator.
 */
export const COMMIT_FORMAT_STATS =
  `${RECORD_SEP}%H${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%s${FIELD_SEP}%D`;

/**
 * Parses `git log --numstat` output produced with {@link COMMIT_FORMAT_STATS}.
 * Each record is `<header line>\n<numstat lines>`; the per-file counts are
 * summed into `additions`/`deletions`. Merge commits show no numstat and so
 * report zero.
 */
export function parseCommitsWithStats(raw: string): Commit[] {
  const commits: Commit[] = [];
  for (const chunk of raw.split(RECORD_SEP)) {
    if (!chunk.trim()) {
      continue;
    }
    const nl = chunk.indexOf('\n');
    const headerLine = (nl === -1 ? chunk : chunk.slice(0, nl)).replace(/\r$/, '');
    const [hash, parents, authorName, authorEmail, authorTime, subject, refs] =
      headerLine.split(FIELD_SEP);
    if (!hash) {
      continue;
    }
    let additions = 0;
    let deletions = 0;
    if (nl !== -1) {
      for (const rawLine of chunk.slice(nl + 1).split('\n')) {
        const parts = rawLine.replace(/\r$/, '').split('\t');
        if (parts.length < 3 || !parts[2].trim()) {
          continue;
        }
        additions += parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
        deletions += parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
      }
    }
    commits.push({
      hash,
      shortHash: hash.slice(0, 7),
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      authorName: authorName ?? '',
      authorEmail: authorEmail ?? '',
      authorDate: Number(authorTime) * 1000,
      subject: subject ?? '',
      refs: parseRefDecoration(refs ?? ''),
      additions,
      deletions,
    });
  }
  return commits;
}

/**
 * Parses the `%D` ref decoration, e.g.
 * `HEAD -> main, origin/main, tag: v1.0`.
 */
export function parseRefDecoration(decoration: string): CommitRef[] {
  if (!decoration.trim()) {
    return [];
  }
  const refs: CommitRef[] = [];
  for (let token of decoration.split(',')) {
    token = token.trim();
    if (!token) {
      continue;
    }
    if (token.startsWith('HEAD -> ')) {
      const name = token.slice('HEAD -> '.length).trim();
      refs.push({ name, type: 'localBranch', isHead: true });
      continue;
    }
    if (token === 'HEAD') {
      refs.push({ name: 'HEAD', type: 'head', isHead: true });
      continue;
    }
    if (token.startsWith('tag: ')) {
      refs.push({ name: token.slice('tag: '.length).trim(), type: 'tag', isHead: false });
      continue;
    }
    const type: CommitRef['type'] = token.includes('/') ? 'remoteBranch' : 'localBranch';
    refs.push({ name: token, type, isHead: false });
  }
  return refs;
}

/**
 * Parses `git show --name-status` output for changed files. Expects the
 * raw block following the commit header (handled separately by GitService).
 */
export function parseNameStatus(raw: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) {
      continue;
    }
    const parts = line.split('\t');
    const status = parts[0]?.trim() ?? '';
    if (!status) {
      continue;
    }
    if (status.startsWith('R') || status.startsWith('C')) {
      // Rename/copy: status \t oldPath \t newPath
      files.push({ status, oldPath: parts[1], path: parts[2] ?? parts[1] });
    } else {
      files.push({ status, path: parts[1] ?? '' });
    }
  }
  return files;
}

/**
 * Resolves the post-change path from a `git --numstat` path field, which for
 * renames is either `old => new` or `dir/{old => new}/file`.
 */
function resolveNumstatPath(p: string): string {
  const brace = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) {
    return (brace[1] + brace[3] + brace[4]).replace(/\/{2,}/g, '/');
  }
  if (p.includes(' => ')) {
    return p.split(' => ')[1];
  }
  return p;
}

/**
 * Parses `git show --numstat` output into a per-path map of line counts.
 * Binary files report `-` for both columns and are recorded as 0/0.
 */
export function parseNumstat(raw: string): Map<string, { additions: number; deletions: number }> {
  const map = new Map<string, { additions: number; deletions: number }>();
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 3) {
      continue;
    }
    const additions = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
    const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
    map.set(resolveNumstatPath(parts.slice(2).join('\t')), { additions, deletions });
  }
  return map;
}

/**
 * Parses `git status --porcelain=v1 -z`-style output (already split on NUL by
 * the caller) into grouped working-tree entries.
 */
export function parseStatus(entries: string[]): StatusEntry[] {
  const result: StatusEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) {
      continue;
    }
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    const x = code[0];
    const y = code[1];

    // Renames/copies consume the following NUL-terminated token (the source).
    if (x === 'R' || x === 'C') {
      i++; // skip original path token
    }

    if (x === 'U' || y === 'U' || (x === 'D' && y === 'D') || (x === 'A' && y === 'A')) {
      result.push({ path, code, group: 'conflict' });
      continue;
    }
    if (code === '??') {
      result.push({ path, code, group: 'untracked' });
      continue;
    }
    // Staged (index) change.
    if (x !== ' ' && x !== '?') {
      result.push({ path, code, group: 'staged' });
    }
    // Working-tree change.
    if (y !== ' ' && y !== '?') {
      result.push({ path, code, group: 'unstaged' });
    }
  }
  return result;
}

/** Convenience grouping for the status dashboard. */
export function groupStatus(entries: StatusEntry[]): Record<WorkingTreeGroup, StatusEntry[]> {
  const groups: Record<WorkingTreeGroup, StatusEntry[]> = {
    staged: [],
    unstaged: [],
    untracked: [],
    conflict: [],
  };
  for (const entry of entries) {
    groups[entry.group].push(entry);
  }
  return groups;
}

/**
 * Parses `git for-each-ref` output. Expected per-line format (FIELD_SEP joined):
 * `<refname>` `<objectname>` `<upstream:short>` `<upstream:track>` `<HEAD>`
 */
export function parseBranches(raw: string): Branch[] {
  const branches: Branch[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) {
      continue;
    }
    const [refname, tip, upstream, track, headMarker] = line.split(FIELD_SEP);
    const isRemote = refname.startsWith('refs/remotes/');
    const name = refname
      .replace(/^refs\/heads\//, '')
      .replace(/^refs\/remotes\//, '');

    // Skip the symbolic `origin/HEAD -> origin/main` pointer.
    if (isRemote && /\/HEAD$/.test(name)) {
      continue;
    }

    const { ahead, behind } = parseTracking(track ?? '');
    branches.push({
      name,
      tip: tip ?? '',
      isRemote,
      isCurrent: headMarker === '*',
      upstream: upstream || undefined,
      ahead,
      behind,
    });
  }
  return branches;
}

/** Parses the `%(upstream:track)` field, e.g. `[ahead 2, behind 1]`. */
export function parseTracking(track: string): { ahead: number; behind: number } {
  const ahead = /ahead (\d+)/.exec(track);
  const behind = /behind (\d+)/.exec(track);
  return {
    ahead: ahead ? Number(ahead[1]) : 0,
    behind: behind ? Number(behind[1]) : 0,
  };
}

/**
 * Parses `git blame --line-porcelain` output into per-line blame records.
 */
export function parseBlamePorcelain(raw: string): BlameLine[] {
  type MutableBlame = { -readonly [K in keyof BlameLine]?: BlameLine[K] };
  const lines: BlameLine[] = [];
  const commitMeta = new Map<string, MutableBlame>();
  const records = raw.split('\n');

  let current: MutableBlame | null = null;
  let currentHash = '';

  for (const record of records) {
    const headerMatch = /^([0-9a-f]{40}) \d+ (\d+)(?: \d+)?$/.exec(record);
    if (headerMatch) {
      currentHash = headerMatch[1];
      const finalLine = Number(headerMatch[2]);
      const cached = commitMeta.get(currentHash) ?? {};
      current = { ...cached, hash: currentHash, line: finalLine };
      continue;
    }
    if (!current) {
      continue;
    }
    if (record.startsWith('author ')) {
      current.authorName = record.slice('author '.length);
    } else if (record.startsWith('author-mail ')) {
      current.authorEmail = record.slice('author-mail '.length).replace(/[<>]/g, '');
    } else if (record.startsWith('author-time ')) {
      current.authorTime = Number(record.slice('author-time '.length)) * 1000;
    } else if (record.startsWith('summary ')) {
      current.summary = record.slice('summary '.length);
    } else if (record.startsWith('\t')) {
      // The actual source line terminates this porcelain block.
      commitMeta.set(currentHash, {
        authorName: current.authorName,
        authorEmail: current.authorEmail,
        authorTime: current.authorTime,
        summary: current.summary,
      });
      lines.push({
        hash: current.hash ?? currentHash,
        authorName: current.authorName ?? 'Unknown',
        authorEmail: current.authorEmail ?? '',
        authorTime: current.authorTime ?? 0,
        summary: current.summary ?? '',
        line: current.line ?? lines.length + 1,
      });
      current = null;
    }
  }
  return lines;
}
