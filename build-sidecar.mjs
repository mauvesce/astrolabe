import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SIDECAR_NAME = 'astrolabe-server';

const rustInfo = execSync('rustc -vV').toString();
const targetMatch = /host: (\S+)/.exec(rustInfo);
if (!targetMatch) {
  throw new Error('Could not determine Rust host target triple.');
}
const targetTriple = targetMatch[1];
const ext = process.platform === 'win32' ? '.exe' : '';

const clientDir = path.resolve('build/client');
const imports = [];
const entries = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else {
      const idx = imports.length;
      const urlPath = '/' + path.relative(clientDir, fullPath).replace(/\\/g, '/');
      const relImport = './' + path.relative(process.cwd(), fullPath).replace(/\\/g, '/');
      imports.push(`import f_${idx} from ${JSON.stringify(relImport)} with { type: "file" };`);
      entries.push(`  [${JSON.stringify(urlPath)}, f_${idx}],`);
    }
  }
}

walk(clientDir);

fs.writeFileSync(
  'embedded-assets.js',
  `${imports.join('\n')}\nexport const embeddedAssets = new Map([\n${entries.join('\n')}\n]);\n`
);

const outDir = path.resolve('src-tauri/binaries');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${SIDECAR_NAME}-${targetTriple}${ext}`);

execSync(`bun build ./server-entry.js --compile --outfile "${outFile}"`, {
  stdio: 'inherit'
});