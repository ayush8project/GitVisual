import * as vscode from 'vscode';
import { RepositoryManager } from '../git/repositoryManager';
import { Commit } from '../git/types';
import { formatDate, truncate } from '../utils/helpers';

type Node = CommitItem | MessageItem;

export class CommitItem extends vscode.TreeItem {
  constructor(readonly commit: Commit, readonly filePath: string, repoRoot: string) {
    super(truncate(commit.subject, 60), vscode.TreeItemCollapsibleState.None);
    this.description = `${commit.authorName} • ${formatDate(commit.authorDate)}`;
    this.tooltip = new vscode.MarkdownString(
      `**${commit.subject}**\n\n` +
        `\`${commit.shortHash}\` — ${commit.authorName} <${commit.authorEmail}>\n\n` +
        `${new Date(commit.authorDate).toLocaleString()}`,
    );
    this.iconPath = new vscode.ThemeIcon('git-commit');
    this.contextValue = 'fileHistoryCommit';
    this.command = {
      command: 'gitvisual.openFileAtCommit',
      title: 'Open Changes',
      arguments: [{ repoRoot, hash: commit.hash, relPath: filePath }],
    };
  }
}

class MessageItem extends vscode.TreeItem {
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
  }
}

/** Tree data provider backing the "File History" view. */
export class FileHistoryProvider implements vscode.TreeDataProvider<Node> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private currentFile?: vscode.Uri;

  constructor(private readonly repos: RepositoryManager) {
    repos.onDidChangeState(() => this.refresh());
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && editor.document.uri.scheme === 'file') {
        this.setFile(editor.document.uri);
      }
    });
    if (vscode.window.activeTextEditor) {
      this.currentFile = vscode.window.activeTextEditor.document.uri;
    }
  }

  setFile(uri: vscode.Uri): void {
    this.currentFile = uri;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: Node): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    if (element) {
      return [];
    }
    if (!this.currentFile) {
      return [new MessageItem('Open a file to see its history.')];
    }
    const repo = this.repos.repositoryForFile(this.currentFile.fsPath);
    if (!repo) {
      return [new MessageItem('File is not in a Git repository.')];
    }
    try {
      const commits = await repo.getFileHistory(this.currentFile.fsPath);
      if (!commits.length) {
        return [new MessageItem('No history for this file.')];
      }
      const relPath = repo.toRelative(this.currentFile.fsPath);
      return commits.map((c) => new CommitItem(c, relPath, repo.root));
    } catch (err) {
      return [new MessageItem(`Error: ${(err as Error).message}`)];
    }
  }
}
