import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StoredCredentials, Preferences } from '../src/types.js';
import {
  getConfigDir,
  ensureConfigDir,
  readCredentials,
  writeCredentials,
  deleteCredentials,
  readPreferences,
  writePreferences,
  deletePreferences,
} from '../src/config.js';

describe('config module', () => {
  let tempDir: string;
  const originalEnv = process.env.SIMPLYCODE_CONFIG_DIR;

  beforeEach(async () => {
    // Create a temp directory for each test
    tempDir = await mkdtemp(join(tmpdir(), 'simplycode-test-'));
    process.env.SIMPLYCODE_CONFIG_DIR = tempDir;
  });

  afterEach(async () => {
    // Clean up
    await rm(tempDir, { recursive: true, force: true });
    process.env.SIMPLYCODE_CONFIG_DIR = originalEnv;
  });

  describe('getConfigDir', () => {
    it('should return SIMPLYCODE_CONFIG_DIR env var when set', () => {
      expect(getConfigDir()).toBe(tempDir);
    });

    it('should return ~/.simplycode when env var not set', () => {
      delete process.env.SIMPLYCODE_CONFIG_DIR;
      const dir = getConfigDir();
      expect(dir).toContain('.simplycode');
    });
  });

  describe('ensureConfigDir', () => {
    it('should create config directory if it does not exist', async () => {
      await rm(tempDir, { recursive: true, force: true });
      await ensureConfigDir();
      const stats = await stat(tempDir);
      expect(stats.isDirectory()).toBe(true);
    });

    it('should not fail if directory already exists', async () => {
      await ensureConfigDir();
      await expect(ensureConfigDir()).resolves.not.toThrow();
    });
  });

  describe('credentials', () => {
    const mockCreds: StoredCredentials = {
      accessToken: 'test-access-token',
      refreshToken: 'test-refresh-token',
      expiresAt: Date.now() + 3600000,
      userId: 'user-123',
      scope: 'api.inference',
    };

    it('should write and read credentials', async () => {
      await writeCredentials(mockCreds);
      const creds = await readCredentials();
      expect(creds).toEqual(mockCreds);
    });

    it('should set chmod 600 on credentials file', async () => {
      await writeCredentials(mockCreds);
      const credsPath = join(tempDir, 'credentials.json');
      const stats = await stat(credsPath);
      const mode = stats.mode & 0o777;
      expect(mode).toBe(0o600);
    });

    it('should return null when credentials file does not exist', async () => {
      const creds = await readCredentials();
      expect(creds).toBeNull();
    });

    it('should return null when credentials file has corrupt JSON', async () => {
      const credsPath = join(tempDir, 'credentials.json');
      await ensureConfigDir();
      await require('node:fs/promises').writeFile(credsPath, 'invalid json', 'utf-8');
      const creds = await readCredentials();
      expect(creds).toBeNull();
    });

    it('should delete credentials file', async () => {
      await writeCredentials(mockCreds);
      await deleteCredentials();
      const creds = await readCredentials();
      expect(creds).toBeNull();
    });
  });

  describe('preferences', () => {
    const mockPrefs: Preferences = {
      defaultClient: 'claude',
    };

    it('should write and read preferences', async () => {
      await writePreferences(mockPrefs);
      const prefs = await readPreferences();
      expect(prefs).toEqual(mockPrefs);
    });

    it('should return null when preferences file does not exist', async () => {
      const prefs = await readPreferences();
      expect(prefs).toBeNull();
    });

    it('should return null when preferences file has corrupt JSON', async () => {
      const prefsPath = join(tempDir, 'preferences.json');
      await ensureConfigDir();
      await require('node:fs/promises').writeFile(prefsPath, 'invalid json', 'utf-8');
      const prefs = await readPreferences();
      expect(prefs).toBeNull();
    });

    it('should delete preferences file', async () => {
      await writePreferences(mockPrefs);
      await deletePreferences();
      const prefs = await readPreferences();
      expect(prefs).toBeNull();
    });
  });
});
