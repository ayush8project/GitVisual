import * as vscode from 'vscode';
import { GitContentProvider } from './git/contentProvider';
import { RepositoryManager } from './git/repositoryManager';
import { registerBranchCommands } from './commands/checkoutCommand';
import { registerCommitCommands } from './commands/commitCommand';
import { registerCompareCommands } from './commands/compareCommand';
import { registerQuickActions } from './commands/quickActions';
import { registerSearchCommand } from './commands/searchCommand';
import { BlameProvider } from './views/blameProvider';
import { BranchTreeProvider } from './views/branchTreeProvider';
import { FileHistoryProvider } from './views/fileHistoryProvider';
import { GraphView } from './views/graphView';
import { StatusProvider } from './views/statusProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const repos = new RepositoryManager();
  context.subscriptions.push(repos);

  // --- Views -----------------------------------------------------------------
  const branchProvider = new BranchTreeProvider(repos);
  const statusProvider = new StatusProvider(repos);
  const fileHistoryProvider = new FileHistoryProvider(repos);
  const blameProvider = new BlameProvider(repos);
  const graphView = new GraphView(context, repos);

  context.subscriptions.push(
    vscode.window.createTreeView('gitvisualBranches', { treeDataProvider: branchProvider }),
    vscode.window.createTreeView('gitvisualStatus', { treeDataProvider: statusProvider }),
    vscode.window.createTreeView('gitvisualFileHistory', { treeDataProvider: fileHistoryProvider }),
    vscode.window.registerWebviewViewProvider(GraphView.viewId, graphView, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    blameProvider,
  );

  // --- Virtual content for diffs --------------------------------------------
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      GitContentProvider.scheme,
      new GitContentProvider(repos),
    ),
  );

  // --- Status bar ------------------------------------------------------------
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'gitvisual.showGraph';
  context.subscriptions.push(statusBar);
  const updateStatusBar = async () => {
    const repo = repos.activeRepository;
    if (!repo) {
      statusBar.hide();
      return;
    }
    const branch = (await repo.getCurrentBranch()) ?? 'detached HEAD';
    statusBar.text = `$(git-branch) ${branch}`;
    statusBar.tooltip = `GitVisual — ${repo.root}\nClick to open the commit graph`;
    statusBar.show();
  };
  context.subscriptions.push(
    repos.onDidChangeState(() => void updateStatusBar()),
    repos.onDidChangeRepositories(() => void updateStatusBar()),
  );

  // --- Command modules -------------------------------------------------------
  registerBranchCommands(context, repos);
  registerCommitCommands(context, repos);
  registerCompareCommands(context, repos);
  registerQuickActions(context, repos);
  registerSearchCommand(context, repos);

  // --- Top-level commands ----------------------------------------------------
  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.showGraph', () => graphView.show()),
    vscode.commands.registerCommand('gitvisual.refreshGraph', () => graphView.forceReload()),
    vscode.commands.registerCommand('gitvisual.refreshBranches', () => branchProvider.refresh()),
    vscode.commands.registerCommand('gitvisual.refreshStatus', () => statusProvider.refresh()),
    vscode.commands.registerCommand('gitvisual.toggleBlame', () => blameProvider.toggle()),

    vscode.commands.registerCommand('gitvisual.showFileHistory', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showInformationMessage('GitVisual: open a file first.');
        return;
      }
      fileHistoryProvider.setFile(editor.document.uri);
      await vscode.commands.executeCommand('gitvisualFileHistory.focus');
    }),

    vscode.commands.registerCommand('gitvisual.selectRepository', async () => {
      const all = repos.getRepositories();
      if (all.length <= 1) {
        void vscode.window.showInformationMessage('GitVisual: only one repository is open.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        all.map((r) => ({
          label: r.root.split(/[\\/]/).pop() ?? r.root,
          description: r.root,
          root: r.root,
        })),
        { placeHolder: 'Select the active repository' },
      );
      if (pick) {
        repos.setActiveRepository(pick.root);
      }
    }),
  );

  // --- Initialize ------------------------------------------------------------
  await repos.initialize();
  await updateStatusBar();

  if (!repos.isGitAvailable) {
    void vscode.window.showWarningMessage(
      'GitVisual: Git was not found on your PATH. Install Git to enable GitVisual features.',
    );
  }
}

export function deactivate(): void {
  // Disposables registered in `context.subscriptions` are cleaned up by VS Code.
}
