import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';

/**
 * Runs a mutating git action behind a progress notification, surfaces git's
 * stderr on failure, and refreshes dependent views on success.
 * Returns `true` when the action succeeded.
 */
export async function runAction(
  repos: RepositoryManager,
  title: string,
  action: () => Promise<string>,
  options: { successMessage?: string } = {},
): Promise<boolean> {
  try {
    const output = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.SourceControl, title: `GitVisual: ${title}` },
      action,
    );
    repos.refresh();
    if (options.successMessage) {
      void vscode.window.setStatusBarMessage(`GitVisual: ${options.successMessage}`, 3000);
    }
    return Boolean(output) || true;
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr;
    const message = (stderr && stderr.trim()) || (err as Error).message;
    void vscode.window.showErrorMessage(`GitVisual: ${title} failed — ${message}`);
    return false;
  }
}
