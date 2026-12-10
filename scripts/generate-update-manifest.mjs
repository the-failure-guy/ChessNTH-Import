/**
 * Generates dist/update-manifest.json and stable-named Windows release artifacts
 * with SHA-256 checksums for GitHub Releases auto-update verification.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const buildInfoPath = path.join(rootDir, 'src', 'shared', 'build-info.json');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return { sha256: hash.digest('hex'), size: buf.length };
}

function findArtifact(dir, regex, excludeNames = [], preferredName = '') {
  if (!fs.existsSync(dir)) return null;
  const excludeSet = new Set(excludeNames.map(n => n.toLowerCase()));
  const entries = fs.readdirSync(dir).filter(name => regex.test(name) && !excludeSet.has(name.toLowerCase()));
  if (!entries.length) return null;
  if (preferredName) {
    const exact = entries.find(name => name.toLowerCase() === preferredName.toLowerCase());
    if (exact) return path.join(dir, exact);
  }
  entries.sort((a, b) => {
    const aTime = fs.statSync(path.join(dir, a)).mtimeMs;
    const bTime = fs.statSync(path.join(dir, b)).mtimeMs;
    return aTime - bTime || a.localeCompare(b);
  });
  return path.join(dir, entries[entries.length - 1]);
}

export function generateUpdateManifest({ distDir: targetDistDir = distDir, buildInfoPath: targetBuildInfoPath = buildInfoPath, env = process.env } = {}) {
  const buildInfo = JSON.parse(fs.readFileSync(targetBuildInfoPath, 'utf8'));
  const repo = String(env.GITHUB_REPOSITORY || buildInfo.repository || 'the-failure-guy/ChessNTH-Import').trim();
  const tag = String(env.RELEASE_TAG || 'latest').trim();
  const version = String(buildInfo.version || '1.0.0').trim();
  const baseDownloadUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}`;

  const nsisStableName = 'HuuDuyChess-Studio-Setup-latest-x64.exe';
  const portableStableName = 'HuuDuyChess-Studio-Portable-latest-x64.exe';

  const nsisSrc = findArtifact(
    targetDistDir,
    /^HuuDuyChess-Studio-Setup-.+-x64\.exe$/i,
    [nsisStableName],
    `HuuDuyChess-Studio-Setup-${version}-x64.exe`,
  );
  const portableSrc = findArtifact(
    targetDistDir,
    /^HuuDuyChess-Studio-Portable-.+-x64\.exe$/i,
    [portableStableName],
    `HuuDuyChess-Studio-Portable-${version}-x64.exe`,
  );

  const assets = {};

  if (nsisSrc) {
    const stablePath = path.join(targetDistDir, nsisStableName);
    fs.copyFileSync(nsisSrc, stablePath);
    const { sha256, size } = sha256File(stablePath);
    assets.nsis = {
      name: nsisStableName,
      size,
      sha256,
      downloadUrl: `${baseDownloadUrl}/${nsisStableName}`,
    };
  }

  if (portableSrc) {
    const stablePath = path.join(targetDistDir, portableStableName);
    fs.copyFileSync(portableSrc, stablePath);
    const { sha256, size } = sha256File(stablePath);
    assets.portable = {
      name: portableStableName,
      size,
      sha256,
      downloadUrl: `${baseDownloadUrl}/${portableStableName}`,
    };
  }

  if (!assets.nsis && !assets.portable) {
    throw new Error(`No Windows .exe artifacts found in ${targetDistDir}. Run "npm run build:win" first.`);
  }

  const manifest = {
    schemaVersion: 1,
    tag,
    repository: repo,
    branch: buildInfo.branch || 'main',
    version: buildInfo.version || '1.0.0',
    commitSha: buildInfo.commitSha || '',
    shortSha: buildInfo.shortSha || '',
    commitMessage: buildInfo.commitMessage || '',
    commitDate: buildInfo.commitDate || '',
    builtAt: buildInfo.builtAt || new Date().toISOString(),
    assets,
  };

  const manifestPath = path.join(targetDistDir, 'update-manifest.json');
  fs.mkdirSync(targetDistDir, { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { manifest, manifestPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { manifest, manifestPath } = generateUpdateManifest();
  console.log(`[update-manifest] Wrote ${manifestPath} for commit ${manifest.shortSha || 'unknown'}`);
  if (manifest.assets.nsis) console.log(`  NSIS:     ${manifest.assets.nsis.name} (${manifest.assets.nsis.size} bytes, sha256=${manifest.assets.nsis.sha256})`);
  if (manifest.assets.portable) console.log(`  Portable: ${manifest.assets.portable.name} (${manifest.assets.portable.size} bytes, sha256=${manifest.assets.portable.sha256})`);
}
