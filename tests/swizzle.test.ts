import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, readFile, mkdir, writeFile, readdir, lstat, readlink, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  readSwizzleState,
  writeSwizzleState,
  activateQwenSwizzle,
  deactivateQwenSwizzle,
  recoverSwizzleState,
  getProjectDirPath,
  isClaudeRunning,
} from '../src/swizzle.js';

// Helper to create a mock Claude JSONL session
function makeSessionJsonl(sessionId: string, content: string): string {
  return JSON.stringify({
    type: 'user',
    uuid: `u-${sessionId}`,
    parentUuid: null,
    sessionId,
    timestamp: '2026-02-15T10:00:00.000Z',
    cwd: '/test/project',
    message: { role: 'user', content },
  }) + '\n' + JSON.stringify({
    type: 'assistant',
    uuid: `a-${sessionId}`,
    parentUuid: `u-${sessionId}`,
    sessionId,
    timestamp: '2026-02-15T10:00:01.000Z',
    cwd: '/test/project',
    message: { role: 'assistant', content: [{ type: 'text', text: `Reply to: ${content}` }] },
  }) + '\n';
}

describe('swizzle module', () => {
  let tempDir: string;
  let claudeProjectsDir: string;
  let projectDir: string;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'sc-swizzle-test-'));
    claudeProjectsDir = join(tempDir, '.claude', 'projects');
    projectDir = join(claudeProjectsDir, '-test-project');

    process.env.SIMPLYCODE_CONFIG_DIR = join(tempDir, '.simplycode');
    process.env.CLAUDE_HOME_DIR = join(tempDir, '.claude');

    // Create the project directory with some sessions
    await mkdir(projectDir, { recursive: true });
    await writeFile(join(projectDir, 'sess-1.jsonl'), makeSessionJsonl('sess-1', 'First session'), 'utf-8');
    await writeFile(join(projectDir, 'sess-2.jsonl'), makeSessionJsonl('sess-2', 'Second session'), 'utf-8');

    // Create a subdirectory (file-history snapshot)
    await mkdir(join(projectDir, 'sess-1'), { recursive: true });
    await writeFile(join(projectDir, 'sess-1', 'snapshot.json'), '{}', 'utf-8');
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    process.env.SIMPLYCODE_CONFIG_DIR = originalEnv.SIMPLYCODE_CONFIG_DIR;
    process.env.CLAUDE_HOME_DIR = originalEnv.CLAUDE_HOME_DIR;
  });

  // --- State management ---

  describe('readSwizzleState / writeSwizzleState', () => {
    it('should return null when no state file exists', async () => {
      const state = await readSwizzleState();
      expect(state).toBeNull();
    });

    it('should persist and read back state', async () => {
      await writeSwizzleState({ mode: 'qwen', projectPath: '/test/project', timestamp: '2026-02-15T10:00:00Z' });
      const state = await readSwizzleState();
      expect(state).toEqual({
        mode: 'qwen',
        projectPath: '/test/project',
        timestamp: '2026-02-15T10:00:00Z',
      });
    });
  });

  // --- Path encoding ---

  describe('getProjectDirPath', () => {
    it('should encode project path like Claude Code', () => {
      const encoded = getProjectDirPath('/Users/paul/Projects/MyApp');
      expect(encoded).toBe('-Users-paul-Projects-MyApp');
    });

    it('should handle paths with trailing slash', () => {
      const encoded = getProjectDirPath('/Users/paul/Projects/MyApp/');
      // Should still work (strip trailing slash)
      expect(encoded).toContain('-Users-paul-Projects-MyApp');
    });
  });

  // --- Swizzle activation ---

  describe('activateQwenSwizzle', () => {
    it('should rename real directory to .anthropic', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1', 'sess-2'], 100000);

      const anthropicDir = `${projectDir}.anthropic`;
      const anthropicStat = await lstat(anthropicDir);
      expect(anthropicStat.isDirectory()).toBe(true);

      // Original sessions should be in .anthropic
      const files = await readdir(anthropicDir);
      expect(files).toContain('sess-1.jsonl');
      expect(files).toContain('sess-2.jsonl');
    });

    it('should create .qwen directory with truncated copies', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1', 'sess-2'], 100000);

      const qwenDir = `${projectDir}.qwen`;
      const qwenStat = await lstat(qwenDir);
      expect(qwenStat.isDirectory()).toBe(true);

      const files = await readdir(qwenDir);
      expect(files).toContain('sess-1.jsonl');
      expect(files).toContain('sess-2.jsonl');
    });

    it('should create symlink pointing to .qwen', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1', 'sess-2'], 100000);

      const linkStat = await lstat(projectDir);
      expect(linkStat.isSymbolicLink()).toBe(true);

      const target = await readlink(projectDir);
      expect(target).toContain('.qwen');
    });

    it('should write swizzle state file', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);

      const state = await readSwizzleState();
      expect(state).not.toBeNull();
      expect(state!.mode).toBe('qwen');
      expect(state!.projectPath).toBe('/test/project');
    });

    it('should symlink non-JSONL items from .anthropic', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);

      const qwenDir = `${projectDir}.qwen`;
      const files = await readdir(qwenDir);
      // The sess-1 subdirectory should be present (symlinked)
      expect(files).toContain('sess-1');

      const subStat = await lstat(join(qwenDir, 'sess-1'));
      expect(subStat.isSymbolicLink()).toBe(true);
    });

    it('should handle already-swizzled state (re-activation)', async () => {
      // Activate once
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);
      // Activate again (should not throw)
      await expect(
        activateQwenSwizzle('/test/project', ['sess-1'], 100000),
      ).resolves.not.toThrow();

      const linkStat = await lstat(projectDir);
      expect(linkStat.isSymbolicLink()).toBe(true);
    });
  });

  // --- Swizzle deactivation ---

  describe('deactivateQwenSwizzle', () => {
    it('should copy new sessions from .qwen to .anthropic', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1', 'sess-2'], 100000);

      // Simulate a new session created during Qwen mode
      const qwenDir = `${projectDir}.qwen`;
      await writeFile(
        join(qwenDir, 'new-sess.jsonl'),
        makeSessionJsonl('new-sess', 'Brand new session'),
        'utf-8',
      );

      await deactivateQwenSwizzle('/test/project');

      const anthropicDir = `${projectDir}.anthropic`;
      const files = await readdir(anthropicDir);
      expect(files).toContain('new-sess.jsonl');
    });

    it('should not copy truncated originals back to .anthropic', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1', 'sess-2'], 100000);
      await deactivateQwenSwizzle('/test/project');

      // Read the anthropic version — it should still be the original (not truncated)
      const anthropicDir = `${projectDir}.anthropic`;
      const originalContent = await readFile(join(anthropicDir, 'sess-1.jsonl'), 'utf-8');
      expect(originalContent).toContain('First session');
    });

    it('should switch symlink to .anthropic', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);
      await deactivateQwenSwizzle('/test/project');

      const linkStat = await lstat(projectDir);
      expect(linkStat.isSymbolicLink()).toBe(true);

      const target = await readlink(projectDir);
      expect(target).toContain('.anthropic');
    });

    it('should update state file', async () => {
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);
      await deactivateQwenSwizzle('/test/project');

      const state = await readSwizzleState();
      expect(state!.mode).toBe('anthropic');
    });
  });

  // --- Crash recovery ---

  describe('recoverSwizzleState', () => {
    it('should restore to anthropic when state says qwen but launching native', async () => {
      // Manually set up a swizzled state
      await activateQwenSwizzle('/test/project', ['sess-1'], 100000);

      // Simulate crash recovery
      await recoverSwizzleState();

      const linkStat = await lstat(projectDir);
      expect(linkStat.isSymbolicLink()).toBe(true);
      const target = await readlink(projectDir);
      expect(target).toContain('.anthropic');
    });

    it('should be a no-op when state is anthropic', async () => {
      await writeSwizzleState({ mode: 'anthropic', projectPath: '/test/project', timestamp: new Date().toISOString() });

      await expect(recoverSwizzleState()).resolves.not.toThrow();
    });

    it('should be a no-op when no state file exists', async () => {
      await expect(recoverSwizzleState()).resolves.not.toThrow();
    });

    it('should handle missing .anthropic dir gracefully', async () => {
      // State says qwen but .anthropic doesn't exist (shouldn't happen, but be safe)
      await writeSwizzleState({ mode: 'qwen', projectPath: '/nonexistent/project', timestamp: new Date().toISOString() });
      await expect(recoverSwizzleState()).resolves.not.toThrow();
    });
  });

  // --- Concurrent session detection ---

  describe('isClaudeRunning', () => {
    it('should return a boolean', async () => {
      const result = await isClaudeRunning();
      expect(typeof result).toBe('boolean');
    });
  });
});
