import * as path from 'path';
import * as vscode from 'vscode';
import { GitContentProvider } from '../git/contentProvider';
import { RepositoryManager } from '../git/repositoryManager';
import { pickRef } from './pickers';

/**
 * Registers reference-comparison commands that drive the native VS Code diff
 * editor (`vscode.diff`) via the virtual `gitvisual:` content scheme.
 */
export function registerCompareCommands(
  context: vscode.ExtensionContext,
  repos: RepositoryManager,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.compareReferences', async () => {
      const repo = repos.activeRepository;
      if (!repo) {
        void vscode.window.showWarningMessage('GitVisual: no repository is active.');
        return;
      }

      const base = await pickRef(repo, 'Select the BASE reference (left side)');
      if (!base) {
        return;
      }
      const target = await pickRef(repo, `Compare ${base} with… (right side)`);
      if (!target) {
        return;
      }

      let files: string[];
      try {
        files = await repo.getDiffFiles(base, target);
      } catch (err) {
        void vscode.window.showErrorMessage(`GitVisual: ${(err as Error).message}`);
        return;
      }
      if (files.length === 0) {
        void vscode.window.showInformationMessage(
          `GitVisual: no differences between ${base} and ${target}.`,
        );
        return;
      }

      const file = await vscode.window.showQuickPick(files, {
        placeHolder: `${files.length} changed file(s) — pick one to diff (${base} ↔ ${target})`,
      });
      if (!file) {
        return;
      }
      openDiff(repo.root, base, target, file, `${path.basename(file)} (${base} ↔ ${target})`);
    }),

    // Invoked from the graph webview and the File History view.
    vscode.commands.registerCommand(
      'gitvisual.openFileAtCommit',
      (arg: { repoRoot: string; hash: string; relPath: string }) => {
        if (!arg?.hash || !arg.relPath) {
          return;
        }
        openDiff(
          arg.repoRoot,
          `${arg.hash}^`,
          arg.hash,
          arg.relPath,
          `${path.basename(arg.relPath)} (${arg.hash.slice(0, 7)})`,
        );
      },
    ),
  );
}

function openDiff(
  repoRoot: string,
  leftRef: string,
  rightRef: string,
  relPath: string,
  title: string,
): void {
  const left = GitContentProvider.uri(repoRoot, leftRef, relPath);
  const right = GitContentProvider.uri(repoRoot, rightRef, relPath);
  void vscode.commands.executeCommand('vscode.diff', left, right, title, {
    preview: true,
  });
}
