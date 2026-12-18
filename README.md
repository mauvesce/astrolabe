<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/lib/assets/logo_dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="src/lib/assets/logo.png" />
    <img alt="Astrolabe" src="src/lib/assets/logo.png" width="112" />
  </picture>
  <h1>Astrolabe</h1>
</div>

> [!WARNING]
> **This entire project is vibecoded.** It is my first time fully vibe coding something, expect rough edges, quirks, and breaking changes. Use at your own risk.

An app containing a collection of utiities to manage server files, connect and test distinct APIs, generate helper scripts, and even manage databases from a single app. While tested, this app was mostly vibecoded with very little code written by me, just use with caution please. 

## Features

### API
- **Explorer**: Send REST and SOAP requests; import endpoints from OpenAPI specs and WSDL definitions.
- **Scenarios**: Chain multi-step API calls with response mapping and database write actions.
- **Credentials**: Store manual credentials or resolve them dynamically via SQL queries.

### Database
- **Explorer**: Browse databases, schemas, and tables; edit data in a grid; run SQL queries with transaction controls.
- **Exporter**: Run SQL queries and export results to XLSX, CSV, JSON, or ZIP.
- **Migration**: Diff table schemas between databases, apply schema changes, and migrate data.
- **Importer**: Import CSV, TSV, JSON, JSONL, XLSX, XML, and compressed archives with column mapping, validation, and presets.

### Command
- Write and execute JavaScript scripts with built-in access to your configured APIs, databases, SSH connections, and data importer.

### Sync
- Compare files and directories across multiple remote targets over SFTP, inspect diffs, and push changes from a master target.

### Filesystem-Based Workspace
- The entire workspace is stored directly on the filesystem, so you can edit configs, queries, and scripts in any code editor and version-control everything with tools like Git.

## Usage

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
```bash
ver=$(curl -fsSL https://api.github.com/repos/mauvesce/astrolabe/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p') && sudo mkdir -p /var/db/repos/local/app-misc/astrolabe-bin && sudo curl -fsSL "https://raw.githubusercontent.com/mauvesce/astrolabe/v${ver}/packaging/gentoo/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild" -o "/var/db/repos/local/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild" && sudo ebuild "/var/db/repos/local/app-misc/astrolabe-bin/astrolabe-bin-${ver}.ebuild" manifest && sudo emerge -av app-misc/astrolabe-bin
```

To install a specific release tag (e.g. `v0.1.8`):

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.sh | bash -s -- v0.1.8
```

```powershell
# Windows (PowerShell)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/mauvesce/astrolabe/main/scripts/install.ps1))) -Tag v0.1.8
```

You can also download installers manually from the **Releases** page. MacOS one requires fixing permissions to execute.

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
