import * as vscode from 'vscode';
import { GitService } from '../git/gitService';
import { RepositoryManager } from '../git/repositoryManager';
import { BlameLine } from '../git/types';
import { applyBlameTemplate, formatDate, truncate } from '../utils/helpers';

interface BlameCache {
  version: number;
  lines: BlameLine[];
}

/**
 * Renders an inline blame annotation at the end of the current line and keeps
 * it in sync as the cursor moves. Blame data is cached per document version.
 */
export class BlameProvider implements vscode.Disposable {
  private enabled: boolean;
  private readonly cache = new Map<string, BlameCache>();
  private readonly disposables: vscode.Disposable[] = [];
  private pending?: NodeJS.Timeout;

  private readonly decoration = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    after: {
      margin: '0 0 0 3em',
      color: new vscode.ThemeColor('editorCodeLens.foreground'),
      fontStyle: 'italic',
    },
  });

  constructor(private readonly repos: RepositoryManager) {
    this.enabled = vscode.workspace
      .getConfiguration('gitvisual')
      .get<boolean>('blame.enabled', true);

    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((e) => this.scheduleUpdate(e.textEditor)),
      vscode.window.onDidChangeActiveTextEditor((editor) => this.update(editor)),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        this.cache.delete(doc.uri.toString());
        if (vscode.window.activeTextEditor?.document === doc) {
          this.update(vscode.window.activeTextEditor);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitvisual.blame')) {
          this.enabled = vscode.workspace
            .getConfiguration('gitvisual')
            .get<boolean>('blame.enabled', true);
          this.update(vscode.window.activeTextEditor);
        }
      }),
    );

    this.update(vscode.window.activeTextEditor);
  }

  /** Flips inline blame on/off at runtime. */
  toggle(): void {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.update(vscode.window.activeTextEditor);
    } else {
      this.clearAll();
    }
    void vscode.window.setStatusBarMessage(
      `GitVisual: inline blame ${this.enabled ? 'enabled' : 'disabled'}`,
      2000,
    );
  }

  private scheduleUpdate(editor: vscode.TextEditor): void {
    if (this.pending) {
      clearTimeout(this.pending);
    }
    this.pending = setTimeout(() => this.update(editor), 120);
  }

  private clearAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      editor.setDecorations(this.decoration, []);
    }
  }

  private async update(editor: vscode.TextEditor | undefined): Promise<void> {
    if (!editor || !this.enabled) {
      return;
    }
    const doc = editor.document;
    if (doc.uri.scheme !== 'file' || doc.isDirty) {
      editor.setDecorations(this.decoration, []);
      return;
    }
    const repo = this.repos.repositoryForFile(doc.uri.fsPath);
    if (!repo) {
      return;
    }

    let blame: BlameLine[];
    try {
      blame = await this.getBlame(repo, doc);
    } catch {
      editor.setDecorations(this.decoration, []);
      return;
    }

    const lineNumber = editor.selection.active.line; // 0-based
    const info = blame[lineNumber];
    if (!info || /^0+$/.test(info.hash)) {
      // Uncommitted / not blamable line.
      editor.setDecorations(this.decoration, []);
      return;
    }

    const template = vscode.workspace
      .getConfiguration('gitvisual')
      .get<string>('blame.format', '${author} • ${date} • ${message}');
    const text = applyBlameTemplate(template, {
      author: info.authorName,
      date: formatDate(info.authorTime),
      message: truncate(info.summary, 50),
      hash: info.hash.slice(0, 8),
    });

    const range = doc.lineAt(lineNumber).range;
    editor.setDecorations(this.decoration, [
      {
        range,
        renderOptions: { after: { contentText: text } },
        hoverMessage: new vscode.MarkdownString(
          `**${info.summary}**\n\n\`${info.hash.slice(0, 8)}\` — ${info.authorName}`,
        ),
      },
    ]);
  }

  private async getBlame(repo: GitService, doc: vscode.TextDocument): Promise<BlameLine[]> {
    const key = doc.uri.toString();
    const cached = this.cache.get(key);
    if (cached && cached.version === doc.version) {
      return cached.lines;
    }
    const lines = await repo.blameFile(doc.uri.fsPath);
    this.cache.set(key, { version: doc.version, lines });
    return lines;
  }

  dispose(): void {
    this.pending && clearTimeout(this.pending);
    this.decoration.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
