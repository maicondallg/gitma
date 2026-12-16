#!/usr/bin/env node

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function collectSigFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSigFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.sig')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function classifyBundle(assetName) {
  const lower = assetName.toLowerCase();
  if (lower.endsWith('.appimage')) {
    return { specific: 'linux-x86_64-appimage', generic: 'linux-x86_64', preferGeneric: true };
  }
  if (lower.endsWith('.deb')) {
    return { specific: 'linux-x86_64-deb', generic: 'linux-x86_64', preferGeneric: false };
  }
  if (lower.endsWith('-setup.exe') || lower.endsWith('.exe')) {
    return { specific: 'windows-x86_64-nsis', generic: 'windows-x86_64', preferGeneric: true };
  }
  if (lower.endsWith('.msi')) {
    return { specific: 'windows-x86_64-msi', generic: 'windows-x86_64', preferGeneric: false };
  }
  return null;
}

export function buildLatestManifest({
  version,
  tag,
  repo = 'maicondallg/gitma',
  assetsDir,
  notes = '',
  pubDate = new Date().toISOString(),
}) {
  if (!version) throw new Error('Missing required --version');
  if (!tag) throw new Error('Missing required --tag');
  if (!assetsDir) throw new Error('Missing required --assets-dir');

  const sigFiles = collectSigFiles(assetsDir);
  const platforms = {};

  for (const sigPath of sigFiles) {
    const sigName = basename(sigPath);
    const assetName = sigName.slice(0, -4);
    const target = classifyBundle(assetName);
    if (!target) continue;

    const signature = readFileSync(sigPath, 'utf8').trim();
    if (!signature) continue;

    const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(assetName)}`;
    const entry = { signature, url };

    platforms[target.specific] = entry;
    if (target.preferGeneric || !platforms[target.generic]) {
      platforms[target.generic] = entry;
    }
  }

  if (Object.keys(platforms).length === 0) {
    throw new Error(`No signed updater artifacts (*.sig) found in ${assetsDir}`);
  }

  return {
    version,
    notes: notes || `Gitma v${version}`,
    pub_date: pubDate,
    platforms,
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      args[key.slice(2)] = '';
    } else {
      args[key.slice(2)] = value;
      i += 1;
    }
  }
  return args;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const assetsDir = resolve(args['assets-dir'] || 'release-assets');
  const outputPath = resolve(args.output || join(assetsDir, 'latest.json'));
  const manifest = buildLatestManifest({
    version: args.version,
    tag: args.tag,
    repo: args.repo || 'maicondallg/gitma',
    assetsDir,
    notes: args.notes || '',
  });
  writeFileSync(outputPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Generated ${outputPath} with platforms: ${Object.keys(manifest.platforms).join(', ')}`);
}
