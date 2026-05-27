import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { Commit } from '../git/types';
import { formatDate, truncate } from '../utils/helpers';

type SearchMode = 'message' | 'author' | 'hash' | 'file';

/** Registers the "Search Commit History" command (feature 9). */
export function registerSearchCommand(
  context: vscode.ExtensionContext,
  repos: RepositoryManager,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.searchCommits', async () => {
      const repo = repos.activeRepository;
      if (!repo) {
        void vscode.window.showWarningMessage('GitVisual: no repository is active.');
        return;
      }

      const mode = await vscode.window.showQuickPick<vscode.QuickPickItem & { mode: SearchMode }>(
        [
          { label: '$(comment) Message', mode: 'message', description: 'Search commit messages' },
          { label: '$(person) Author', mode: 'author', description: 'Search by author name/email' },
          { label: '$(git-commit) Hash', mode: 'hash', description: 'Look up a specific commit' },
          { label: '$(file) File', mode: 'file', description: 'Commits that touched a file path' },
        ],
        { placeHolder: 'Search commit history by…' },
      );
      if (!mode) {
        return;
      }

      const term = await vscode.window.showInputBox({
        prompt: `Search by ${mode.mode}`,
        placeHolder: mode.mode === 'file' ? 'src/extension.ts' : 'search term',
        validateInput: (v) => (v.trim() ? undefined : 'Please enter a search term.'),
      });
      if (!term) {
        return;
      }

      let results: Commit[];
      try {
        results = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Window, title: 'GitVisual: searching…' },
          () =>
            repo.searchCommits({
              text: mode.mode === 'message' ? term : undefined,
              author: mode.mode === 'author' ? term : undefined,
              hash: mode.mode === 'hash' ? term : undefined,
              file: mode.mode === 'file' ? term : undefined,
            }),
        );
      } catch (err) {
        void vscode.window.showErrorMessage(`GitVisual: ${(err as Error).message}`);
        return;
      }

      if (results.length === 0) {
        void vscode.window.showInformationMessage('GitVisual: no matching commits.');
        return;
      }

      const picked = await vscode.window.showQuickPick(
        results.map((c) => ({
          label: truncate(c.subject, 64),
          description: `${c.shortHash} • ${c.authorName} • ${formatDate(c.authorDate)}`,
          commit: c,
        })),
        { placeHolder: `${results.length} result(s) — select a commit to inspect its files`, matchOnDescription: true },
      );
      if (!picked) {
        return;
      }

      // Drill into the chosen commit's changed files.
      const details = await repo.getCommitDetails(picked.commit.hash);
      if (details.files.length === 0) {
        void vscode.window.showInformationMessage('GitVisual: this commit has no file changes.');
        return;
      }
      const file = await vscode.window.showQuickPick(
        details.files.map((f) => ({ label: f.path, description: f.status })),
        { placeHolder: 'Open changes for a file' },
      );
      if (file) {
        void vscode.commands.executeCommand('gitvisual.openFileAtCommit', {
          repoRoot: repo.root,
          hash: details.hash,
          relPath: file.label,
        });
      }
    }),
  );
}
