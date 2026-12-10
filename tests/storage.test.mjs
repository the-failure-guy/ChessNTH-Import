import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStorage } from '../src/main/storage.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-studio-storage-'));
}

test('Config defaults, recent server deduplication, and persistence', () => {
  const dir = makeTmpDir();
  try {
    const store = createStorage(dir);
    const def = store.getConfig();
    assert.equal(def.serverUrl, 'http://localhost:3000');
    assert.equal(def.lang, 'vi');

    store.saveConfig({ serverUrl: 'https://huuduychess.vn///', lang: 'en', theme: 'dark' });
    const updated = store.getConfig();
    assert.equal(updated.serverUrl, 'https://huuduychess.vn');
    assert.equal(updated.lang, 'en');
    assert.equal(updated.theme, 'dark');
    assert.equal(updated.recentServers[0], 'https://huuduychess.vn');
    assert.ok(updated.recentServers.includes('http://localhost:3000'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Session storage uses safeStorage encryption when available and hides plaintext token on disk', () => {
  const dir = makeTmpDir();
  try {
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: str => Buffer.from(`ENC:${str}`, 'utf8'),
      decryptString: buf => {
        const s = buf.toString('utf8');
        assert.ok(s.startsWith('ENC:'));
        return s.slice(4);
      },
    };
    const store = createStorage(dir, { safeStorage: mockSafeStorage });
    store.saveSession({
      serverUrl: 'http://localhost:3000',
      token: 'super-secret-admin-token',
      username: 'admin',
      expiresAt: Date.now() + 60000,
    });
    const rawDisk = fs.readFileSync(path.join(dir, 'session.json'), 'utf8');
    assert.equal(rawDisk.includes('super-secret-admin-token'), false, 'Token must not be stored in plaintext when safeStorage is enabled');

    const loaded = store.getSession();
    assert.equal(loaded.token, 'super-secret-admin-token');
    assert.equal(loaded.username, 'admin');

    store.clearSession();
    assert.equal(store.getSession(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Drafts persistence and graceful recovery from corrupted JSON files', () => {
  const dir = makeTmpDir();
  try {
    const store = createStorage(dir);
    assert.deepEqual(store.getDrafts(), []);
    store.saveDrafts([{ draftId: 'd1', kind: 'exercise', titleVi: 'Test' }]);
    assert.equal(store.getDrafts().length, 1);

    // Corrupt all JSON files on disk -> storage recovers cleanly instead of throwing
    fs.writeFileSync(path.join(dir, 'config.json'), '{corrupted', 'utf8');
    fs.writeFileSync(path.join(dir, 'session.json'), 'not-json', 'utf8');
    fs.writeFileSync(path.join(dir, 'drafts.json'), '[broken', 'utf8');

    assert.equal(store.getConfig().serverUrl, 'http://localhost:3000');
    assert.equal(store.getSession(), null);
    assert.deepEqual(store.getDrafts(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
