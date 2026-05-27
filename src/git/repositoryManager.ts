import * as vscode from 'vscode';
import { GitService } from './gitService';

/**
 * Owns the set of discovered repositories, tracks the "active" repository that
 * commands operate on, and emits change events so views can refresh. Designed
 * to degrade gracefully when Git is missing or no repository is open.
 */
export class RepositoryManager implements vscode.Disposable {
  private gitPath = 'git';
  private gitAvailable = false;
  private readonly repositories = new Map<string, GitService>();
  private active?: GitService;
  private watchers: vscode.FileSystemWatcher[] = [];
  private pollTimer?: NodeJS.Timeout;
  private refreshDebounce?: NodeJS.Timeout;
  private readonly disposables: vscode.Disposable[] = [];

  private readonly _onDidChangeRepositories = new vscode.EventEmitter<void>();
  /** Fires when the set of repositories or the active repository changes. */
  readonly onDidChangeRepositories = this._onDidChangeRepositories.event;

  private readonly _onDidChangeState = new vscode.EventEmitter<GitService | undefined>();
  /** Fires (debounced) when the active repository's git state changes. */
  readonly onDidChangeState = this._onDidChangeState.event;

  get isGitAvailable(): boolean {
    return this.gitAvailable;
  }

  get hasRepositories(): boolean {
    return this.repositories.size > 0;
  }

  get activeRepository(): GitService | undefined {
    return this.active;
  }

  getRepositories(): GitService[] {
    return [...this.repositories.values()];
  }

  /** Looks up the service for an exact repository root. */
  getRepository(root: string): GitService | undefined {
    return this.repositories.get(root);
  }

  /** Locates git, discovers repositories and wires up change detection. */
  async initialize(): Promise<void> {
    try {
      this.gitPath = await GitService.locateGit();
      // A cheap sanity check that the binary actually runs.
      await new GitService(process.cwd(), this.gitPath).run(['--version']);
      this.gitAvailable = true;
    } catch {
      this.gitAvailable = false;
    }

    if (this.gitAvailable) {
      await this.refreshRepositories();
      this.registerWorkspaceListeners();
    }

    this.updateContext();
    this._onDidChangeRepositories.fire();
  }

  /** Re-discovers repositories (e.g. after a folder is added/removed). */
  async refreshRepositories(): Promise<void> {
    if (!this.gitAvailable) {
      return;
    }
    const roots = await GitService.discoverRepositories(this.gitPath);
    const rootSet = new Set(roots);

    // Drop repositories that disappeared.
    for (const existing of [...this.repositories.keys()]) {
      if (!rootSet.has(existing)) {
        this.repositories.delete(existing);
      }
    }
    // Add newly-discovered repositories.
    for (const root of roots) {
      if (!this.repositories.has(root)) {
        this.repositories.set(root, new GitService(root, this.gitPath));
      }
    }

    if (!this.active || !this.repositories.has(this.active.root)) {
      this.active = this.repositories.values().next().value;
    }

    this.setupWatchers();
    this.updateContext();
    this._onDidChangeRepositories.fire();
  }

  /** Forces dependent views to refresh (e.g. after a mutating command). */
  refresh(): void {
    this._onDidChangeState.fire(this.active);
  }

  setActiveRepository(root: string): void {
    const repo = this.repositories.get(root);
    if (repo) {
      this.active = repo;
      this.updateContext();
      this._onDidChangeRepositories.fire();
      this._onDidChangeState.fire(repo);
    }
  }

  /** Resolves the repository that owns the given file, if any. */
  repositoryForFile(filePath: string): GitService | undefined {
    // Normalize separators (and case on Windows) so built-in-API roots and
    // rev-parse roots compare consistently.
    const norm = (p: string) => {
      const slashed = p.replace(/\\/g, '/');
      return process.platform === 'win32' ? slashed.toLowerCase() : slashed;
    };
    const file = norm(filePath);
    let best: GitService | undefined;
    for (const repo of this.repositories.values()) {
      const root = norm(repo.root);
      if (file === root || file.startsWith(root + '/')) {
        if (!best || repo.root.length > best.root.length) {
          best = repo; // most specific (deepest) match wins
        }
      }
    }
    return best ?? this.active;
  }

  // ---------------------------------------------------------------------------
  // Change detection
  // ---------------------------------------------------------------------------

  private registerWorkspaceListeners(): void {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refreshRepositories()),
      vscode.workspace.onDidSaveTextDocument(() => this.scheduleRefresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitvisual.graph.refreshInterval')) {
          this.setupPolling();
        }
      }),
    );

    void GitService.getBuiltInApi().then((api) => {
      if (!api) {
        return;
      }
      this.disposables.push(
        api.onDidOpenRepository(() => void this.refreshRepositories()),
        api.onDidCloseRepository(() => void this.refreshRepositories()),
      );
    });

    this.setupPolling();
  }

  private setupWatchers(): void {
    for (const w of this.watchers) {
      w.dispose();
    }
    this.watchers = [];

    const autoRefresh = vscode.workspace
      .getConfiguration('gitvisual')
      .get<boolean>('graph.autoRefresh', true);
    if (!autoRefresh) {
      return;
    }

    for (const repo of this.repositories.values()) {
      // Watch the refs/HEAD/index that signal interesting git state changes.
      const pattern = new vscode.RelativePattern(
        repo.root,
        '.git/{HEAD,ORIG_HEAD,MERGE_HEAD,index,packed-refs,refs/**}',
      );
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      const onChange = () => this.scheduleRefresh();
      watcher.onDidChange(onChange);
      watcher.onDidCreate(onChange);
      watcher.onDidDelete(onChange);
      this.watchers.push(watcher);
    }
  }

  private setupPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    const seconds = vscode.workspace
      .getConfiguration('gitvisual')
      .get<number>('graph.refreshInterval', 0);
    if (seconds && seconds > 0) {
      this.pollTimer = setInterval(() => this.scheduleRefresh(), seconds * 1000);
    }
  }

  /** Coalesces bursts of change notifications into a single refresh. */
  private scheduleRefresh(): void {
    if (this.refreshDebounce) {
      clearTimeout(this.refreshDebounce);
    }
    this.refreshDebounce = setTimeout(() => {
      this._onDidChangeState.fire(this.active);
    }, 350);
  }

  /** Surfaces state to `when` clauses (menus, welcome views). */
  private updateContext(): void {
    void vscode.commands.executeCommand(
      'setContext',
      'gitvisual.inRepo',
      this.repositories.size > 0,
    );
    void vscode.commands.executeCommand(
      'setContext',
      'gitvisual.gitMissing',
      !this.gitAvailable,
    );
  }

  dispose(): void {
    this.pollTimer && clearInterval(this.pollTimer);
    this.refreshDebounce && clearTimeout(this.refreshDebounce);
    this.watchers.forEach((w) => w.dispose());
    this.disposables.forEach((d) => d.dispose());
    this._onDidChangeRepositories.dispose();
    this._onDidChangeState.dispose();
  }
}
