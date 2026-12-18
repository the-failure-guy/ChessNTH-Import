/**
 * Runs all test suites for HuuDuyChess Studio.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suites = [
  'tests/chessLogic.test.mjs',
  'tests/storage.test.mjs',
  'tests/lectureScript.test.mjs',
  'tests/updater.test.mjs',
  'tests/apiClient.test.mjs',
  'tests/electronE2e.test.mjs',
  'tests/updaterE2e.test.mjs',
];

function runSuite(file) {
  return new Promise((resolve, reject) => {
    console.log(`\n=== Running ${file} ===`);
    const child = spawn(process.execPath, ['--test', file], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (code === 0) resolve();
      else reject(new Error(`${file} exited with code ${code}`));
    });
  });
}

let failed = 0;
for (const file of suites) {
  try {
    await runSuite(file);
  } catch (err) {
    console.error(`[FAIL] ${err.message}`);
    failed += 1;
  }
}

if (failed > 0) {
  console.error(`\n${failed} test suite(s) failed.`);
  process.exit(1);
}
console.log('\nALL TEST SUITES PASSED.');
