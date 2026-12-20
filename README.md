# App Manager

Simple tracker for app ideas (name, address, notes). Single static page at `public/apps/index.html`; data is stored in the browser's localStorage (with JSON export/import).

Deploy: `npx wrangler deploy` -> https://apptetite.com/apps


## Local repo dashboard (not deployed)

`start.cmd` (or `node local/server.mjs`) starts a dashboard at http://localhost:4173, bound to 127.0.0.1 only, that lists every git repo under your home folder (two levels deep) with branch, uncommitted changes, ahead/behind and last commit, plus Fetch / Pull (fast-forward only) / Push (never forced) and Clone buttons.

- `registry/repos.json` is the shared inventory of repos, kept in GitHub. **Save registry to GitHub** pulls this repo, merges in any repos found on this computer, commits `registry/repos.json` and pushes. On another computer, a repo in the registry that is not there yet shows a Clone button.
- Nothing under `local/` is published: `wrangler deploy` only uploads `public/`. The existing /apps page is unchanged.
- Optional machine settings go in `local/config.json` (see `local/config.example.json`). Set `AM_BASE` to scan a folder other than your home folder.
- Needs Node 18+ and git; uses `gh auth git-credential` for fetch/pull/push/clone when `gh` is installed.

## Launcher (desktop shortcut dashboard, not deployed)

`launcher.cmd` opens http://localhost:4174, a page of shortcuts to websites, programs and files, and starts its hidden local server (127.0.0.1 only) if it is not running. Type to filter and press Enter to open the first match; **+ Add** / **Edit** manage items, stored in `launcher/launchers.json`. A website item can have a *start-with* program: if the site is not answering, that program is started first (e.g. App Manager uses `local/serve.cmd`). **Quit server** stops it. Make a desktop shortcut to `launcher.cmd` (set it to run minimized).
