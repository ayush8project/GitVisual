import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { pickRef } from './pickers';
import { runAction } from './runAction';

/** Registers the quick Git actions: pull, push, fetch, sync, stash, cherry-pick. */
export function registerQuickActions(
  context: vscode.ExtensionContext,
  repos: RepositoryManager,
): void {
  const active = () => {
    const repo = repos.activeRepository;
    if (!repo) {
      void vscode.window.showWarningMessage('GitVisual: no repository is active.');
    }
    return repo;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.pull', async () => {
      const repo = active();
      if (repo) {
        await runAction(repos, 'pull', () => repo.pull(), { successMessage: 'pulled' });
      }
    }),

    vscode.commands.registerCommand('gitvisual.push', async () => {
      const repo = active();
      if (!repo) {
        return;
      }
      const ok = await runAction(repos, 'push', () => repo.push(), { successMessage: 'pushed' });
      if (!ok) {
        const current = await repo.getCurrentBranch();
        if (current) {
          const choice = await vscode.window.showWarningMessage(
            `Push failed. Publish "${current}" and set its upstream to origin?`,
            'Publish Branch',
          );
          if (choice === 'Publish Branch') {
            await runAction(repos, `publish ${current}`, () => repo.push(current), {
              successMessage: 'published',
            });
          }
        }
      }
    }),

    vscode.commands.registerCommand('gitvisual.fetch', async () => {
      const repo = active();
      if (repo) {
        await runAction(repos, 'fetch', () => repo.fetch(), { successMessage: 'fetched' });
      }
    }),

    vscode.commands.registerCommand('gitvisual.sync', async () => {
      const repo = active();
      if (!repo) {
        return;
      }
      const pulled = await runAction(repos, 'sync (pull)', () => repo.pull());
      if (pulled) {
        await runAction(repos, 'sync (push)', () => repo.push(), { successMessage: 'synced' });
      }
    }),

    vscode.commands.registerCommand('gitvisual.stash', async () => {
      const repo = active();
      if (!repo) {
        return;
      }
      const message = await vscode.window.showInputBox({
        prompt: 'Optional stash message',
        placeHolder: 'WIP…',
      });
      if (message === undefined) {
        return; // cancelled
      }
      await runAction(repos, 'stash', () => repo.stash(message || undefined), {
        successMessage: 'changes stashed',
      });
    }),

    vscode.commands.registerCommand('gitvisual.stashPop', async () => {
      const repo = active();
      if (repo) {
        await runAction(repos, 'pop stash', () => repo.stashPop(), {
          successMessage: 'stash popped',
        });
      }
    }),

    vscode.commands.registerCommand('gitvisual.cherryPick', async () => {
      const repo = active();
      if (!repo) {
        return;
      }
      const ref = await pickRef(repo, 'Select a commit to cherry-pick onto the current branch');
      if (!ref) {
        return;
      }
      await runAction(repos, `cherry-pick ${ref.slice(0, 7)}`, () => repo.cherryPick(ref), {
        successMessage: 'cherry-picked',
      });
    }),
  );
}
