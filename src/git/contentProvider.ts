import * as vscode from 'vscode';
import { RepositoryManager } from './repositoryManager';

/**
 * Serves file contents at an arbitrary git ref through a virtual `gitvisual:`
 * document scheme. This powers the native VS Code diff editor for comparisons
 * and file-history views without writing temp files to disk.
 *
 * URI shape: `gitvisual:/<relPath>?root=<repoRoot>&ref=<ref>`
 */
export class GitContentProvider implements vscode.TextDocumentContentProvider {
  static readonly scheme = 'gitvisual';

  constructor(private readonly repos: RepositoryManager) {}

  /** Builds a virtual URI for `relPath` at `ref` within `repoRoot`. */
  static uri(repoRoot: string, ref: string, relPath: string): vscode.Uri {
    return vscode.Uri.from({
      scheme: GitContentProvider.scheme,
      path: '/' + relPath.replace(/^\/+/, ''),
      query: new URLSearchParams({ root: repoRoot, ref }).toString(),
    });
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const root = params.get('root') ?? '';
    const ref = params.get('ref') ?? 'HEAD';
    const relPath = uri.path.replace(/^\/+/, '');

    const repo = this.repos.getRepository(root) ?? this.repos.activeRepository;
    if (!repo) {
      return '';
    }
    return repo.show(ref, relPath);
  }
}
