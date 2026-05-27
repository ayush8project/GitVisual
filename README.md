# GitVisual

A local-first Git productivity extension for Visual Studio Code — an interactive
commit graph, inline blame, file history, a branch explorer, reference
comparison, and the everyday Git actions you reach for most. Inspired by GitLens
and Git Graph.

**Everything runs locally.** GitVisual shells out to your installed `git`
binary (preferring the path the built-in Git extension already resolved). There
is no backend server, no telemetry, and no paid API.

---

## Features

### 1. Interactive Commit Graph
Open **GitVisual: Show Commit Graph** to render an interactive graph of branches,
merges, tags and the `HEAD` pointer in a Webview. Lanes are laid out client-side
from each commit's parents (no fragile ASCII parsing), so the graph stays
readable on busy histories. Click any commit to inspect it.

### 2. Commit Details Panel
Selecting a commit shows its hash, author, date, full message, and the list of
changed files. Click a file to open its diff in the native VS Code diff editor.

### 3. Compare Any Two References
**GitVisual: Compare References…** lets you diff branch↔branch, branch↔commit,
commit↔commit, or tag↔branch. Pick the two refs and a changed file, and the diff
opens in the built-in editor via a virtual `gitvisual:` document scheme (no temp
files are written to disk).

### 4. Inline Git Blame
A subtle annotation (`Author • when • summary`) appears at the end of the current
line and follows your cursor. Toggle it with **GitVisual: Toggle Inline Blame**
or the `gitvisual.blame.enabled` setting; customize the text via
`gitvisual.blame.format`.

### 5. File History
The **File History** view lists every commit that touched the active file, with
author and date. Click an entry to diff that file across the commit.

### 6. Branch Explorer
The **Branches** view groups local branches, remote branches and tags, marks the
current branch, and shows ahead/behind indicators. Right-click for **checkout**,
**create**, **delete**, **merge**, and **rebase**.

### 7. Quick Git Actions
From the Command Palette: **Pull**, **Push**, **Fetch**, **Sync**, **Commit**,
**Stash**, **Pop Stash**, and **Cherry-pick**.

### 8. Repository Status Dashboard
The **Status** view groups staged, unstaged, untracked and conflicting files.
Stage/unstage inline and open changes with a click.

### 9. Search Commit History
**GitVisual: Search Commit History…** searches by message, author, hash, or a
changed file path, then lets you drill into a result's files. The graph also has
a live filter box.

### 10. Configurable
See **Settings** below.

---

## Requirements

- **VS Code** 1.85.0 or newer.
- **Git** installed and available on your `PATH` (or discoverable by the built-in
  Git extension). If Git is missing, GitVisual degrades gracefully and tells you.

Multi-root workspaces and multiple repositories are supported; switch the active
repository with **GitVisual: Select Active Repository…**.

---

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `gitvisual.blame.enabled` | `true` | Show the inline blame annotation. |
| `gitvisual.blame.format` | `${author} • ${date} • ${message}` | Blame template. Tokens: `${author}`, `${date}`, `${message}`, `${hash}`. |
| `gitvisual.dateFormat` | `relative` | `relative`, `short`, or `iso`. |
| `gitvisual.graph.maxCommits` | `500` | Max commits loaded into the graph. |
| `gitvisual.graph.autoRefresh` | `true` | Refresh views when the repo changes. |
| `gitvisual.graph.refreshInterval` | `0` | Polling interval (seconds); `0` relies on file watchers. |
| `gitvisual.theme` | `auto` | Graph theme: `auto`, `light`, or `dark`. |

---

## Commands

All commands are under the **GitVisual** category in the Command Palette
(`Ctrl/Cmd+Shift+P`): Show Commit Graph, Compare References, Toggle Inline Blame,
Show File History, Search Commit History, Pull, Push, Fetch, Sync, Commit, Stash,
Pop Stash, Cherry-pick, Create/Delete/Merge/Rebase/Checkout branch, and Select
Active Repository.

---

## Build from source

```bash
# 1. Install dependencies
npm install

# 2. Compile (transpiles TS to ./out and copies webview assets)
npm run compile

# or keep rebuilding on change
npm run watch
```

### Run / debug the extension
1. Open this folder in VS Code.
2. Press <kbd>F5</kbd> (the included `.vscode/launch.json` runs the
   **Run Extension** configuration). A new *Extension Development Host* window
   opens with GitVisual loaded.
3. Open a folder that is a Git repository and try the commands above.

### Package a `.vsix`

```bash
npm run package        # produces gitvisual-<version>.vsix via @vscode/vsce
```

Install the packaged build with:

```bash
code --install-extension gitvisual-0.1.0.vsix
```

---

## Publish to the VS Code Marketplace

> Publishing is optional — the `.vsix` above works for local/manual install.

1. **Create a publisher** at <https://marketplace.visualstudio.com/manage> and a
   matching **Azure DevOps Personal Access Token** (scope: *Marketplace →
   Manage*). See the
   [official guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension).
2. Set `"publisher"` in `package.json` to your publisher ID and add a 128×128
   `media/icon.png` (then re-add `"icon": "media/icon.png"` to `package.json`).
3. Log in and publish:

   ```bash
   npx @vscode/vsce login <your-publisher-id>
   npm run publish            # npx @vscode/vsce publish
   # or bump + publish: npx @vscode/vsce publish minor
   ```

To publish to the **Open VSX Registry** (for VSCodium etc.):

```bash
npx ovsx publish gitvisual-0.1.0.vsix -p <open-vsx-token>
```

---

## Project structure

```
src/
  extension.ts              # activation & wiring
  git/
    gitService.ts           # promise-based git CLI wrapper (per repo)
    gitParser.ts            # raw stdout -> typed models
    repositoryManager.ts    # multi-repo discovery, active repo, change events
    contentProvider.ts      # virtual `gitvisual:` scheme for diffs
    types.ts                # shared domain models
  views/
    graphView.ts            # commit graph webview controller
    branchTreeProvider.ts   # Branches tree
    statusProvider.ts       # Status dashboard tree
    blameProvider.ts        # inline blame decorations
    fileHistoryProvider.ts  # File History tree
  commands/
    compareCommand.ts       # compare refs + open file@commit
    checkoutCommand.ts      # checkout/create/delete/merge/rebase
    commitCommand.ts        # commit + stage/unstage/open changes
    quickActions.ts         # pull/push/fetch/sync/stash/cherry-pick
    searchCommand.ts        # search commit history
    pickers.ts / runAction.ts
  webview/
    graph.html / graph.js / graph.css
  utils/
    helpers.ts
```

## Architecture notes

- **No backend, no paid APIs.** All data comes from the local `git` CLI.
- **Strongly typed** throughout; `tsc --strict` with no unused locals/params.
- **Resilient:** missing Git, no repository, detached HEAD, and command failures
  are handled with clear messages instead of crashes.
- **Reactive:** a `FileSystemWatcher` on each repo's `.git` (plus optional
  polling and save events) refreshes views automatically, debounced.
- **Performant:** the graph loads a bounded number of commits
  (`gitvisual.graph.maxCommits`) and renders edges as one-row segments to avoid
  overlap on large histories.

## License

MIT — see [LICENSE](LICENSE).
