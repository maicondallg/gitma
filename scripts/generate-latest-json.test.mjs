import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLatestManifest } from './generate-latest-json.mjs';

test('builds latest.json with specific bundle targets and generic fallbacks', () => {
  const root = mkdtempSync(join(tmpdir(), 'gitma-latest-json-'));
  try {
    mkdirSync(join(root, 'deb'), { recursive: true });
    mkdirSync(join(root, 'appimage'), { recursive: true });
    mkdirSync(join(root, 'nsis'), { recursive: true });
    mkdirSync(join(root, 'msi'), { recursive: true });

    writeFileSync(join(root, 'deb', 'Gitma_0.1.18_amd64.deb.sig'), 'SIG_DEB\n');
    writeFileSync(join(root, 'appimage', 'Gitma_0.1.18_amd64.AppImage.sig'), 'SIG_APPIMAGE\n');
    writeFileSync(join(root, 'nsis', 'Gitma_0.1.18_x64-setup.exe.sig'), 'SIG_NSIS\n');
    writeFileSync(join(root, 'msi', 'Gitma_0.1.18_x64_en-US.msi.sig'), 'SIG_MSI\n');

    const manifest = buildLatestManifest({
      version: '0.1.18',
      tag: 'v0.1.18',
      repo: 'maicondallg/gitma',
      assetsDir: root,
      pubDate: '2026-12-16T12:00:00Z',
    });

    assert.equal(manifest.version, '0.1.18');
    assert.equal(manifest.pub_date, '2026-12-16T12:00:00Z');
    assert.equal(
      manifest.platforms['linux-x86_64-deb'].url,
      'https://github.com/maicondallg/gitma/releases/download/v0.1.18/Gitma_0.1.18_amd64.deb',
    );
    assert.equal(manifest.platforms['linux-x86_64-deb'].signature, 'SIG_DEB');
    assert.equal(manifest.platforms['linux-x86_64-appimage'].signature, 'SIG_APPIMAGE');
    assert.equal(manifest.platforms['linux-x86_64'].signature, 'SIG_APPIMAGE');
    assert.equal(manifest.platforms['windows-x86_64-nsis'].signature, 'SIG_NSIS');
    assert.equal(manifest.platforms['windows-x86_64-msi'].signature, 'SIG_MSI');
    assert.equal(manifest.platforms['windows-x86_64'].signature, 'SIG_NSIS');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('throws when no signed updater artifacts are present', () => {
  const root = mkdtempSync(join(tmpdir(), 'gitma-latest-json-empty-'));
  try {
    assert.throws(
      () =>
        buildLatestManifest({
          version: '0.1.18',
          tag: 'v0.1.18',
          assetsDir: root,
        }),
      /No signed updater artifacts/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
