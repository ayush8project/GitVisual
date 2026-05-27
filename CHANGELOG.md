# Changelog

All notable changes to GitVisual are documented here.

## [0.1.0] - 2026-05-27

Initial release.

### Added
- Interactive commit graph webview with client-side lane layout (branches,
  merges, tags, HEAD) and a live filter.
- Commit details panel with changed files and one-click diffs.
- Compare any two references (branch/commit/tag) via the native diff editor.
- Inline Git blame that follows the cursor, with a configurable template.
- File History view for the active file.
- Branch Explorer with checkout/create/delete/merge/rebase and ahead/behind
  indicators.
- Repository Status dashboard (staged / unstaged / untracked / conflicts) with
  inline stage & unstage.
- Quick actions: pull, push, fetch, sync, commit, stash, pop stash, cherry-pick.
- Search commit history by message, author, hash, or file.
- Multi-repository support with an active-repository switcher.
- Auto-refresh via `.git` file watchers, optional polling, and save events.
- Settings for blame visibility/format, date format, max commits, auto-refresh,
  refresh interval, and graph theme.
