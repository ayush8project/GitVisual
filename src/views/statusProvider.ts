import * as path from 'path';
import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { groupStatus } from '../git/gitParser';
import { StatusEntry, WorkingTreeGroup } from '../git/types';

type Node = StatusGroupItem | FileItem | MessageItem;

const GROUP_META: Record<WorkingTreeGroup, { label: string; icon: string }> = {
  staged: { label: 'Staged Changes', icon: 'check' },
  unstaged: { label: 'Changes', icon: 'edit' },
  untracked: { label: 'Untracked', icon: 'question' },
  conflict: { label: 'Merge Conflicts', icon: 'warning' },
};

class StatusGroupItem extends vscode.TreeItem {
  constructor(readonly group: WorkingTreeGroup, count: number) {
    super(GROUP_META[group].label, vscode.TreeItemCollapsibleState.Expanded);
    this.description = String(count);
    this.contextValue = `statusgroup-${group}`;
    this.iconPath = new vscode.ThemeIcon(GROUP_META[group].icon);
  }
}

export class FileItem extends vscode.TreeItem {
  readonly absPath: string;
  constructor(readonly entry: StatusEntry, repoRoot: string) {
    super(path.basename(entry.path), vscode.TreeItemCollapsibleState.None);
    this.absPath = path.join(repoRoot, entry.path);
    this.description = path.dirname(entry.path) === '.' ? '' : path.dirname(entry.path);
    this.resourceUri = vscode.Uri.file(this.absPath);
    this.tooltip = `${entry.code}  ${entry.path}`;
    this.contextValue =
      entry.group === 'staged'
        ? 'change-staged'
        : entry.group === 'unstaged'
          ? 'change-unstaged'
          : `change-${entry.group}`;
    this.command = {
      command: 'gitvisual.openChanges',
      title: 'Open Changes',
      arguments: [this],
    };
  }
}

class MessageItem extends vscode.TreeItem {
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
  }
}

/** Tree data provider backing the "Status" dashboard view. */
export class StatusProvider implements vscode.TreeDataProvider<Node> {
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
      return [new MessageItem('No Git repository found.')];
    }
    try {
      const grouped = groupStatus(await repo.getStatus());
      if (!element) {
        const order: WorkingTreeGroup[] = ['conflict', 'staged', 'unstaged', 'untracked'];
        const groups = order
          .filter((g) => grouped[g].length > 0)
          .map((g) => new StatusGroupItem(g, grouped[g].length));
        return groups.length ? groups : [new MessageItem('Working tree clean ✓')];
      }
      if (element instanceof StatusGroupItem) {
        return grouped[element.group].map((e) => new FileItem(e, repo.root));
      }
      return [];
    } catch (err) {
      return [new MessageItem(`Error: ${(err as Error).message}`)];
    }
  }
}
