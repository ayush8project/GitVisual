import * as vscode from 'vscode';
import { GitService } from '../git/gitService';
import { formatDate, truncate } from '../utils/helpers';

interface RefPick extends vscode.QuickPickItem {
  ref?: string;
  manual?: boolean;
}

/**
 * Presents a unified picker over branches, tags and recent commits and returns
 * the chosen ref (or a manually-typed ref/commit), or `undefined` if cancelled.
 */
export async function pickRef(
  repo: GitService,
  placeHolder = 'Select a branch, tag or commit',
): Promise<string | undefined> {
  const items: RefPick[] = [];
  try {
    const [branches, tags, commits] = await Promise.all([
      repo.getBranches(),
      repo.getTags(),
      repo.getCommits({ maxCount: 30, all: true }),
    ]);

    const locals = branches.filter((b) => !b.isRemote);
    const remotes = branches.filter((b) => b.isRemote);

    if (locals.length) {
      items.push({ label: 'Local Branches', kind: vscode.QuickPickItemKind.Separator });
      for (const b of locals) {
        items.push({
          label: `$(git-branch) ${b.name}`,
          description: b.isCurrent ? 'current' : undefined,
          ref: b.name,
        });
      }
    }
    if (remotes.length) {
      items.push({ label: 'Remote Branches', kind: vscode.QuickPickItemKind.Separator });
      for (const b of remotes) {
        items.push({ label: `$(cloud) ${b.name}`, ref: b.name });
      }
    }
    if (tags.length) {
      items.push({ label: 'Tags', kind: vscode.QuickPickItemKind.Separator });
      for (const t of tags) {
        items.push({ label: `$(tag) ${t.name}`, ref: t.name });
      }
    }
    items.push({ label: 'Recent Commits', kind: vscode.QuickPickItemKind.Separator });
    for (const c of commits) {
      items.push({
        label: `$(git-commit) ${truncate(c.subject, 50)}`,
        description: `${c.shortHash} • ${c.authorName} • ${formatDate(c.authorDate)}`,
        ref: c.hash,
      });
    }
  } catch (err) {
    void vscode.window.showErrorMessage(`GitVisual: ${(err as Error).message}`);
    return undefined;
  }

  items.unshift({
    label: '$(edit) Enter ref or commit manually…',
    alwaysShow: true,
    manual: true,
  });

  const choice = await vscode.window.showQuickPick(items, {
    placeHolder,
    matchOnDescription: true,
  });
  if (!choice) {
    return undefined;
  }
  if (choice.manual) {
    return vscode.window.showInputBox({
      prompt: 'Enter a branch name, tag, or commit hash',
      placeHolder: 'e.g. main, v1.2.0, 1a2b3c4',
    });
  }
  return choice.ref;
}
