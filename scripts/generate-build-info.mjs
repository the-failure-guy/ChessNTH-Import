/**
 * Generates src/shared/build-info.json with exact Git commit metadata & repository info
 * before packaging or CI releases. Safe to run outside a git checkout (falls back gracefully).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = path.join(rootDir, 'package.json');
const outPath = path.join(rootDir, 'src', 'shared', 'build-info.json');

function readJsonSafe(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function runGit(args) {
  try {
    return execFileSync('git', args, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
  } catch {
    return '';
  }
}

export function parseRepoSlug(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  // owner/repo
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input)) {
    return input.replace(/\.git$/i, '');
  }
  // git@github.com:owner/repo.git
  const sshMatch = input.match(/^git@github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i);
  if (sshMatch) return sshMatch[1];
  // https://github.com/owner/repo(.git)
  try {
    const url = new URL(input.replace(/^git\+/, ''));
    if (/^(?:www\.)?github\.com$/i.test(url.hostname)) {
      const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) {
        const slug = `${parts[0]}/${parts[1].replace(/\.git$/i, '')}`;
        if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) return slug;
      }
    }
  } catch {}
  return '';
}

export function generateBuildInfo({ env = process.env, write = true } = {}) {
  const pkg = readJsonSafe(pkgPath, { version: '1.0.0' });
  const existing = readJsonSafe(outPath, {});

  const rawCommitSha = String(env.GITHUB_SHA || runGit(['rev-parse', 'HEAD']) || existing.commitSha || '').trim();
  const commitSha = /^[0-9a-f]{7,40}$/i.test(rawCommitSha) ? rawCommitSha.toLowerCase() : '';
  const shortSha = commitSha ? commitSha.slice(0, 7) : '';

  let branch = String(env.GITHUB_REF_NAME || '').trim();
  if (!branch) {
    const gitBranch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (gitBranch && gitBranch !== 'HEAD') branch = gitBranch;
  }
  if (!branch) branch = String(existing.branch || 'main').trim() || 'main';

  const commitMessage = String(
    env.BUILD_COMMIT_MESSAGE || runGit(['log', '-1', '--pretty=%s']) || existing.commitMessage || '',
  )
    .split(/\r?\n/)[0]
    .trim()
    .slice(0, 240);

  const commitDate = String(
    env.BUILD_COMMIT_DATE || runGit(['log', '-1', '--pretty=%cI']) || existing.commitDate || '',
  ).trim();

  const pkgRepo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  const repository =
    parseRepoSlug(env.GITHUB_REPOSITORY) ||
    parseRepoSlug(runGit(['remote', 'get-url', 'origin'])) ||
    parseRepoSlug(pkgRepo) ||
    parseRepoSlug(existing.repository) ||
    'the-failure-guy/ChessNTH-Import';

  const buildInfo = {
    version: String(pkg.version || '1.0.0'),
    commitSha,
    shortSha,
    branch,
    commitMessage,
    commitDate,
    repository,
    builtAt: new Date().toISOString(),
  };

  if (write) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(buildInfo, null, 2)}\n`, 'utf8');
  }
  return buildInfo;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const info = generateBuildInfo();
  console.log(
    `[build-info] v${info.version} (${info.shortSha || 'no-git'}) repo=${info.repository} branch=${info.branch}`,
  );
}
