import * as vscode from 'vscode';
import { GitService } from '../git/gitService';
import { RepositoryManager } from '../git/repositoryManager';
import { BranchItem } from '../views/branchTreeProvider';
import { pickRef } from './pickers';
import { runAction } from './runAction';

/** Registers branch-management commands (checkout, create, delete, merge, rebase). */
export function registerBranchCommands(
  context: vscode.ExtensionContext,
  repos: RepositoryManager,
): void {
  const requireRepo = (): GitService | undefined => {
    const repo = repos.activeRepository;
    if (!repo) {
      void vscode.window.showWarningMessage('GitVisual: no repository is active.');
    }
    return repo;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('gitvisual.checkout', async (item?: BranchItem) => {
      const repo = requireRepo();
      if (!repo) {
        return;
      }
      let ref = item?.branch.name;
      if (!ref) {
        ref = await pickRef(repo, 'Select a branch/commit to check out');
      }
      if (!ref) {
        return;
      }
      // Checking out a remote branch creates a local tracking branch.
      if (item?.branch.isRemote) {
        const local = ref.replace(/^[^/]+\//, '');
        await runAction(repos, `checkout ${local}`, () => repo.checkout(local));
      } else {
        await runAction(repos, `checkout ${ref}`, () => repo.checkout(ref as string));
      }
    }),

    vscode.commands.registerCommand('gitvisual.checkoutRef', async (ref: string) => {
      const repo = requireRepo();
      if (repo && ref) {
        await runAction(repos, `checkout ${ref}`, () => repo.checkout(ref));
      }
    }),

    vscode.commands.registerCommand('gitvisual.createBranch', async () => {
      const repo = requireRepo();
      if (!repo) {
        return;
      }
      const name = await vscode.window.showInputBox({
        prompt: 'New branch name',
        validateInput: (v) =>
          /\s/.test(v) ? 'Branch names cannot contain spaces.' : undefined,
      });
      if (!name) {
        return;
      }
      const useCustom = await vscode.window.showQuickPick(['From current HEAD', 'From another ref…'], {
        placeHolder: 'Where should the branch start?',
      });
      if (!useCustom) {
        return;
      }
      let start: string | undefined;
      if (useCustom === 'From another ref…') {
        start = await pickRef(repo, 'Select the starting point');
        if (!start) {
          return;
        }
      }
      await runAction(repos, `create ${name}`, () => repo.checkoutNewBranch(name, start));
    }),

    vscode.commands.registerCommand('gitvisual.deleteBranch', async (item?: BranchItem) => {
      const repo = requireRepo();
      if (!repo) {
        return;
      }
      const name = item?.branch.name ?? (await pickRef(repo, 'Select a branch to delete'));
      if (!name) {
        return;
      }
      const confirm = await vscode.window.showWarningMessage(
        `Delete branch "${name}"?`,
        { modal: true },
        'Delete',
      );
      if (confirm !== 'Delete') {
        return;
      }
      const ok = await runAction(repos, `delete ${name}`, () => repo.deleteBranch(name));
      if (!ok) {
        const force = await vscode.window.showWarningMessage(
          `"${name}" is not fully merged. Force delete?`,
          { modal: true },
          'Force Delete',
        );
        if (force === 'Force Delete') {
          await runAction(repos, `force delete ${name}`, () => repo.deleteBranch(name, true));
        }
      }
    }),

    vscode.commands.registerCommand('gitvisual.mergeBranch', async (item?: BranchItem) => {
      const repo = requireRepo();
      if (!repo) {
        return;
      }
      const name = item?.branch.name ?? (await pickRef(repo, 'Select a branch to merge into current'));
      if (!name) {
        return;
      }
      await runAction(repos, `merge ${name}`, () => repo.merge(name));
    }),

    vscode.commands.registerCommand('gitvisual.rebaseBranch', async (item?: BranchItem) => {
      const repo = requireRepo();
      if (!repo) {
        return;
      }
      const name = item?.branch.name ?? (await pickRef(repo, 'Rebase current branch onto…'));
      if (!name) {
        return;
      }
      const confirm = await vscode.window.showWarningMessage(
        `Rebase the current branch onto "${name}"?`,
        { modal: true },
        'Rebase',
      );
      if (confirm === 'Rebase') {
        await runAction(repos, `rebase onto ${name}`, () => repo.rebase(name));
      }
    }),
  );
}
