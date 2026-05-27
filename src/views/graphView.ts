import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { getNonce } from '../utils/helpers';

/**
 * Manages the interactive commit-graph webview panel. The heavy lifting of
 * lane layout and rendering happens in `webview/graph.js`; this class is the
 * data/IPC bridge between the extension host and that webview.
 */
export class GraphView {
  public static readonly viewType = 'gitvisual.graph';
  private panel?: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repos: RepositoryManager,
  ) {
    // Keep the graph live as the repository changes.
    repos.onDidChangeState(() => this.reload());
    repos.onDidChangeRepositories(() => this.reload());
  }

  /** Opens (or focuses) the graph panel. */
  async show(): Promise<void> {
    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;
    if (this.panel) {
      this.panel.reveal(column);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      GraphView.viewType,
      'Commit Graph',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview')],
      },
    );

    this.panel.webview.html = this.getHtml(this.panel.webview);

    this.panel.webview.onDidReceiveMessage(
      (msg) => this.handleMessage(msg),
      undefined,
      this.disposables,
    );
    this.panel.onDidDispose(() => this.dispose(), undefined, this.disposables);
  }

  /** Triggers a graph refresh if the panel is open and visible. */
  reload(): void {
    if (this.panel?.visible) {
      void this.loadData();
    }
  }

  /** Forces a data reload whenever the panel exists (used by the refresh command). */
  async forceReload(): Promise<void> {
    await this.show();
    await this.loadData();
  }

  private async loadData(): Promise<void> {
    const repo = this.repos.activeRepository;
    if (!this.panel) {
      return;
    }
    if (!repo) {
      this.panel.webview.postMessage({ type: 'error', message: 'No Git repository found.' });
      return;
    }
    const maxCount = vscode.workspace
      .getConfiguration('gitvisual')
      .get<number>('graph.maxCommits', 500);
    const theme = vscode.workspace.getConfiguration('gitvisual').get<string>('theme', 'auto');
    try {
      const [commits, current] = await Promise.all([
        repo.getCommits({ maxCount, all: true }),
        repo.getCurrentBranch(),
      ]);
      this.panel.webview.postMessage({
        type: 'data',
        repoName: repo.root.split(/[\\/]/).pop(),
        currentBranch: current,
        theme,
        commits,
      });
    } catch (err) {
      this.panel.webview.postMessage({
        type: 'error',
        message: (err as Error).message,
      });
    }
  }

  private async handleMessage(msg: { type: string; [k: string]: unknown }): Promise<void> {
    const repo = this.repos.activeRepository;
    switch (msg.type) {
      case 'ready':
        await this.loadData();
        break;
      case 'selectCommit': {
        if (!repo || typeof msg.hash !== 'string') {
          break;
        }
        try {
          const details = await repo.getCommitDetails(msg.hash);
          this.panel?.webview.postMessage({ type: 'commitDetails', details });
        } catch (err) {
          void vscode.window.showErrorMessage(`GitVisual: ${(err as Error).message}`);
        }
        break;
      }
      case 'openFile': {
        if (!repo || typeof msg.hash !== 'string' || typeof msg.path !== 'string') {
          break;
        }
        void vscode.commands.executeCommand('gitvisual.openFileAtCommit', {
          repoRoot: repo.root,
          hash: msg.hash,
          relPath: msg.path,
        });
        break;
      }
      case 'checkout': {
        if (typeof msg.ref === 'string') {
          void vscode.commands.executeCommand('gitvisual.checkoutRef', msg.ref);
        }
        break;
      }
      default:
        break;
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const base = vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(base, 'graph.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(base, 'graph.css'));
    const nonce = getNonce();
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} https: data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`,
    ].join('; ');

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Commit Graph</title>
</head>
<body>
  <div id="toolbar">
    <span id="repo-name"></span>
    <input id="search" type="text" placeholder="Filter commits (message, author, hash)…" />
    <span id="count"></span>
  </div>
  <div id="container">
    <div id="graph-pane">
      <svg id="graph-svg" xmlns="http://www.w3.org/2000/svg"></svg>
      <div id="rows"></div>
    </div>
    <div id="details-pane">
      <div id="details-empty">Select a commit to see its details.</div>
      <div id="details" hidden></div>
    </div>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
    this.disposables.forEach((d) => d.dispose());
    this.disposables.length = 0;
  }
}
