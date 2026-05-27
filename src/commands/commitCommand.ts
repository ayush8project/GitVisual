import * as path from 'path';
import * as vscode from 'vscode';
import { GitContentProvider } from '../git/contentProvider';
import { groupStatus } from '../git/gitParser';
import { RepositoryManager } from '../git/repositoryManager';
import { FileItem } from '../views/statusProvider';
import { runAction } from './runAction';

/** Registers commit and working-tree (stage / unstage / open changes) commands. */
export function registerCommitCommands(
  context: vscode.ExtensionContext,
  repos: RepositoryManager,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.commit', async () => {
      const repo = repos.activeRepository;
      if (!repo) {
        void vscode.window.showWarningMessage('GitVisual: no repository is active.');
        return;
      }

      const status = groupStatus(await repo.getStatus());
      const hasStaged = status.staged.length > 0;
      if (!hasStaged && status.unstaged.length === 0 && status.untracked.length === 0) {
        void vscode.window.showInformationMessage('GitVisual: nothing to commit.');
        return;
      }

      const message = await vscode.window.showInputBox({
        prompt: hasStaged
          ? `Commit ${status.staged.length} staged file(s)`
          : 'Commit message (no files staged — tracked changes will be staged)',
        placeHolder: 'Commit message',
        validateInput: (v) => (v.trim() ? undefined : 'A commit message is required.'),
      });
      if (!message) {
        return;
      }

      await runAction(repos, 'commit', () => repo.commit(message, !hasStaged), {
        successMessage: 'committed',
      });
    }),

    vscode.commands.registerCommand('gitvisual.stageFile', async (item?: FileItem) => {
      const repo = repos.activeRepository;
      if (repo && item) {
        await runAction(repos, `stage ${path.basename(item.entry.path)}`, () =>
          repo.stage(item.entry.path),
        );
      }
    }),

    vscode.commands.registerCommand('gitvisual.unstageFile', async (item?: FileItem) => {
      const repo = repos.activeRepository;
      if (repo && item) {
        await runAction(repos, `unstage ${path.basename(item.entry.path)}`, () =>
          repo.unstage(item.entry.path),
        );
      }
    }),

    vscode.commands.registerCommand('gitvisual.openChanges', async (item?: FileItem) => {
      const repo = repos.activeRepository;
      if (!repo || !item) {
        return;
      }
      const fileUri = vscode.Uri.file(item.absPath);
      // Untracked / deleted / conflicting files just open directly.
      if (item.entry.group === 'untracked' || item.entry.code.includes('D')) {
        await vscode.commands.executeCommand('vscode.open', fileUri);
        return;
      }
      const head = GitContentProvider.uri(repo.root, 'HEAD', item.entry.path);
      await vscode.commands.executeCommand(
        'vscode.diff',
        head,
        fileUri,
        `${path.basename(item.entry.path)} (Working Tree)`,
      );
    }),
  );
}
