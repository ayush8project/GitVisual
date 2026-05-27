import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { Branch } from '../git/types';

type Node = GroupItem | BranchItem | MessageItem;

class GroupItem extends vscode.TreeItem {
  constructor(label: string, readonly kind: 'local' | 'remote' | 'tags', count: number) {
    super(label, vscode.TreeItemCollapsibleState.Expanded);
    this.description = String(count);
    this.contextValue = `group-${kind}`;
    this.iconPath = new vscode.ThemeIcon(kind === 'tags' ? 'tag' : 'git-branch');
  }
}

export class BranchItem extends vscode.TreeItem {
  constructor(readonly branch: Branch) {
    super(branch.name, vscode.TreeItemCollapsibleState.None);
    this.contextValue = branch.isRemote ? 'branch-remote' : 'branch-local';

    const indicators: string[] = [];
    if (branch.ahead) {
      indicators.push(`↑${branch.ahead}`);
    }
    if (branch.behind) {
      indicators.push(`↓${branch.behind}`);
    }
    if (branch.upstream && !branch.isRemote) {
      indicators.push(branch.upstream);
    }
    this.description = indicators.join('  ');

    this.iconPath = new vscode.ThemeIcon(
      branch.isCurrent ? 'check' : branch.isRemote ? 'cloud' : 'git-branch',
      branch.isCurrent ? new vscode.ThemeColor('gitDecoration.modifiedResourceForeground') : undefined,
    );

    this.tooltip = new vscode.MarkdownString(
      `**${branch.name}**\n\n` +
        `Tip: \`${branch.tip.slice(0, 8)}\`\n\n` +
        (branch.upstream ? `Upstream: \`${branch.upstream}\`\n\n` : '') +
        (branch.ahead || branch.behind
          ? `Ahead ${branch.ahead}, behind ${branch.behind}`
          : 'Up to date'),
    );

    // Single click checks out (only for non-current branches).
    if (!branch.isCurrent) {
      this.command = {
        command: 'gitvisual.checkout',
        title: 'Checkout',
        arguments: [this],
      };
    }
  }
}

class MessageItem extends vscode.TreeItem {
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'message';
  }
}

/** Tree data provider backing the "Branches" view. */
export class BranchTreeProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly repos: RepositoryManager) {
    repos.onDidChangeRepositories(() => this.refresh());
    repos.onDidChangeState(() => this.refresh());
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: Node): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    const repo = this.repos.activeRepository;
    if (!repo) {
      if (!this.repos.isGitAvailable) {
        return [new MessageItem('Git was not found on your PATH.')];
      }
      return [new MessageItem('No Git repository found.')];
    }

    try {
      if (!element) {
        const branches = await repo.getBranches();
        const tags = await repo.getTags();
        const local = branches.filter((b) => !b.isRemote);
        const remote = branches.filter((b) => b.isRemote);
        const groups: Node[] = [new GroupItem('Local', 'local', local.length)];
        if (remote.length) {
          groups.push(new GroupItem('Remotes', 'remote', remote.length));
        }
        if (tags.length) {
          groups.push(new GroupItem('Tags', 'tags', tags.length));
        }
        return groups;
      }

      if (element instanceof GroupItem) {
        const branches = await repo.getBranches();
        if (element.kind === 'local') {
          return branches
            .filter((b) => !b.isRemote)
            .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || a.name.localeCompare(b.name))
            .map((b) => new BranchItem(b));
        }
        if (element.kind === 'remote') {
          return branches
            .filter((b) => b.isRemote)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((b) => new BranchItem(b));
        }
        if (element.kind === 'tags') {
          const tags = await repo.getTags();
          return tags.map(
            (t) =>
              new BranchItem({
                name: t.name,
                tip: t.tip,
                isRemote: false,
                isCurrent: false,
                ahead: 0,
                behind: 0,
              }),
          );
        }
      }
      return [];
    } catch (err) {
      return [new MessageItem(`Error: ${(err as Error).message}`)];
    }
  }
}
