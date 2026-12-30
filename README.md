<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/logo.png" />
    <img alt="Astrolabe" src="docs/logo.png" width="112" />
  </picture>

  <h1>Astrolabe</h1>

  <p>A desktop utility suite for databases, REST/SOAP APIs, SFTP directory syncing, and local scripts — backed by plain files on disk.</p>

  <br />

  [Showcase](#showcase) &nbsp;|&nbsp; [Features](#features) &nbsp;|&nbsp; [Installation](#installation) &nbsp;|&nbsp; [Keybinds](#keybinds)
</div>

<br />

> [!WARNING]
> **This entire project is vibecoded.** It is my first time fully vibe coding something, expect rough edges, quirks, and breaking changes. Use at your own risk.

<br />

<div align="center">
  <img src="docs/screenshots/05-db-explorer.png" alt="Astrolabe Database Explorer" width="880" />

  <sub>Browse Postgres, MySQL, and SQL Server tables, edit rows with staged SQL previews, inspect foreign keys, and export visible columns directly.</sub>
</div>

<br />

An app containing a collection of utilities to manage server files, connect and test distinct APIs, run helper scripts, and manage databases from a single place. While tested, this app was mostly vibecoded with very little code written by me, just use with caution please.

---

<h2 id="showcase">Showcase</h2>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/01-api-explorer.png" alt="API Explorer" width="100%" />
      <br /><b>API Explorer</b><br />
      Send REST and SOAP requests, copy as cURL, resolve credentials dynamically via SQL queries, and import endpoints from OpenAPI or WSDL definitions.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/02-api-scenarios.png" alt="API Scenarios" width="100%" />
      <br /><b>Multi-Step Scenarios</b><br />
      Chain API requests together with response variable mapping, step breakpoints, and database write actions.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/04-directory-sync.png" alt="Directory Sync & Diff" width="100%" />
      <br /><b>Directory Sync &amp; Diff</b><br />
      Compare files across multiple remote SFTP servers or local folders, jump to paths with live SFTP autocomplete, inspect diffs side-by-side, and revert from history.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/07-db-migration.png" alt="Database Schema & Data Migration" width="100%" />
      <br /><b>Schema &amp; Data Migration</b><br />
      Diff table schemas between databases, inspect or apply DDL changes, and migrate rows with insert, update, or upsert modes.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/03-command-mode.png" alt="Command Scripts" width="100%" />
      <br /><b>Command Scripts</b><br />
      Write and run JavaScript (<code>.mjs</code>) scripts and shared helpers with built-in access to your configured APIs, databases, SSH connections, and data importer.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/06-command-palette.png" alt="Global Command Palette" width="100%" />
      <br /><b>Command Palette &amp; Quick Jump</b><br />
      Press <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> to run any action or switch modes, or <kbd>⌘</kbd> + <kbd>K</kbd> to jump straight to tables, views, saved queries, or endpoints.
    </td>
  </tr>
</table>

---

<h2 id="features">Features</h2>

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Database Explorer</b><br />
      Browse Postgres, MySQL, and SQL Server databases, schemas, tables, views, routines, and custom <code>FROM</code> queries. Stage row edits and deletes in the grid with SQL preview before saving, transaction controls, foreign-key inspection, and a searchable column picker.
    </td>
    <td width="50%" valign="top">
      <b>SQL Console, Extractors &amp; Exporter</b><br />
      Run SQL tabs with schema-aware autocomplete and query history. Copy selections using built-in or custom <code>.mjs</code> data extractors, and export tables (respecting filters, sort order, and visible columns) or queries to XLSX, CSV, JSON, or ZIP.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Migration &amp; Importer</b><br />
      Diff table schemas between databases and apply DDL or migrate data (insert, update, upsert). Import CSV, TSV, JSON, JSONL, XLSX, XML, and compressed archives with column mapping, validation, and reusable presets.
    </td>
    <td width="50%" valign="top">
      <b>API Explorer, Scenarios &amp; Credentials</b><br />
      Test REST and SOAP endpoints, import OpenAPI/WSDL specs, chain multi-step scenarios with breakpoints and DB write steps, and store manual or SQL-backed dynamic credentials.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Directory Sync (SFTP &amp; Local)</b><br />
      Compare directories across multiple remote SFTP servers or local folders, navigate with live path autocomplete, inspect side-by-side diffs, push from a master target, and revert changes from sync history.
    </td>
    <td width="50%" valign="top">
      <b>Command Scripts</b><br />
      Author and execute <code>.mjs</code> scripts and shared helpers with live log streaming, progress bars, and direct access to your workspace APIs, databases, and SSH connections.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Filesystem-Based Workspace</b><br />
      The entire workspace lives directly on disk as plain files, so you can edit configs, queries, and scripts in any editor and version-control them with Git. Local per-machine UI state is kept separate in <code>.state/</code>.
    </td>
    <td width="50%" valign="top">
      <b>SSH Tunnels, MCP &amp; AI Prompts</b><br />
      Tunnel database connections over SSH, monitor or disconnect active sessions from one modal, expose workspace tools over MCP, and manage reusable AI workspace prompts.
    </td>
  </tr>
</table>

---

<h2 id="installation">Installation</h2>

### Desktop App (Install / Update)

Run the command for your OS to install the latest release (re-running the same command updates an existing installation):

**macOS & Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.sh | bash
```

***.deb package***
```bash
curl -fsSL https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.sh | bash -- --deb
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.ps1 | iex
```

***Arch Linux***
```bash
tmpdir=$(mktemp -d) && curl -fsSL https://raw.githubusercontent.com/mauvesce/astrolabe/main/packaging/aur/PKGBUILD -o "$tmpdir/PKGBUILD" && (cd "$tmpdir" && makepkg -si) && rm -rf "$tmpdir"
```

***Gentoo***
Uses `/var/db/repos/local` by default (override with `OVERLAY=/path/to/overlay`). Detects `doas`, `sudo`, or root and registers the local overlay if missing:
```bash
OVERLAY="${OVERLAY:-/var/db/repos/local}"
ELEV=$([ "$(id -u)" -eq 0 ] && echo "" || command -v doas || command -v sudo)
ver=$(curl -fsSL https://api.github.com/repos/mauvesce/astrolabe/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
if [ ! -f "$OVERLAY/profiles/repo_name" ]; then
  $ELEV mkdir -p "$OVERLAY/metadata" "$OVERLAY/profiles" /etc/portage/repos.conf
  echo "local" | $ELEV tee "$OVERLAY/profiles/repo_name" >/dev/null
  printf "masters = gentoo\nauto-sync = false\n" | $ELEV tee "$OVERLAY/metadata/layout.conf" >/dev/null
  printf "[local]\nlocation = %s\nauto-sync = no\n" "$OVERLAY" | $ELEV tee /etc/portage/repos.conf/local.conf >/dev/null
fi
$ELEV mkdir -p "$OVERLAY/app-misc/astrolabe-bin"
$ELEV curl -fsSL "https://raw.githubusercontent.com/mauvesce/astrolabe/v${ver}/packaging/gentoo/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild" -o "$OVERLAY/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild"
$ELEV ebuild "$OVERLAY/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild" manifest
$ELEV emerge -av app-misc/astrolabe-bin
```

<details>
<summary><b>Install a specific release tag</b> (e.g. <code>v0.1.8</code>)</summary>
<br />

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.sh | bash -s -- v0.1.8
```

```powershell
# Windows (PowerShell)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.ps1))) -Tag v0.1.8
```

</details>

<br />

You can also download installers manually from the **Releases** page. The macOS build requires fixing permissions to execute.

### Run as a Server

Clone the repository and start the server:

```bash
npm install
npm run build
npm start
```

Or run in development mode:

```bash
npm run dev
```

---

<h2 id="keybinds">Keybinds</h2>

All shortcuts are customizable in **Settings → Keybinds** (on Windows/Linux, use <kbd>Ctrl</kbd> in place of <kbd>⌘</kbd>):

| Keys | Action |
|---|---|
| <kbd>⌘</kbd> + <kbd>K</kbd> / <kbd>⌘</kbd> + <kbd>P</kbd> | Context-aware Quick Jump (tables/views/saved queries in DB, inline search in API/Command/Sync) |
| <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> | Global Command Palette (actions, modes, workspaces) |
| <kbd>⌘</kbd> + <kbd>1</kbd> – <kbd>4</kbd> | Switch mode (API, Command, Sync, Database) |
| <kbd>⌘</kbd> + <kbd>B</kbd> | Toggle sidebar |
| <kbd>⌘</kbd> + <kbd>Enter</kbd> | Run primary action (send request, run script, execute SQL) |
| <kbd>⌘</kbd> + <kbd>T</kbd> / <kbd>⌘</kbd> + <kbd>W</kbd> | New SQL console tab / close active DB tab |
| <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd> | Toggle SQL query history |
| <kbd>⌘</kbd> + <kbd>,</kbd> | Open Settings |
| <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Active Connections modal |
| <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>A</kbd> | AI Workspace Prompts |
