import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Mock child_process, auth, and gateway-client before imports
vi.mock('node:child_process');
vi.mock('../src/auth.js');
vi.mock('../src/gateway-client.js');

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { getValidToken } from '../src/auth.js';
import { getGatewayUrl } from '../src/gateway-client.js';

import {
  showContinueLaunchMenu,
  showContinueExitMenu,
} from '../src/continue-launch.js';
import { listClaudeSessions, listContinueSessions } from '../src/session-brief.js';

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

describe('continue-launch module', () => {
  let tempDir: string;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    vi.clearAllMocks();
    tempDir = await mkdtemp(join(tmpdir(), 'sc-launch-continue-test-'));
    process.env.SIMPLYCODE_CONFIG_DIR = join(tempDir, '.simplycode');
    process.env.CONTINUE_HOME_DIR = join(tempDir, '.continue');
    process.env.CLAUDE_HOME_DIR = join(tempDir, '.claude');

    vi.mocked(getValidToken).mockResolvedValue('test-access-token');
    vi.mocked(getGatewayUrl).mockReturnValue('http://localhost:8080');
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    process.env.SIMPLYCODE_CONFIG_DIR = originalEnv.SIMPLYCODE_CONFIG_DIR;
    process.env.CONTINUE_HOME_DIR = originalEnv.CONTINUE_HOME_DIR;
    process.env.CLAUDE_HOME_DIR = originalEnv.CLAUDE_HOME_DIR;
  });

  describe('showContinueLaunchMenu', () => {
    it('should return "fresh" when no Claude sessions exist', async () => {
      const result = await showContinueLaunchMenu('/nonexistent/project');
      expect(result).toEqual({ action: 'fresh' });
    });

    it('should list available Claude sessions for a project', async () => {
      const claudeDir = join(tempDir, '.claude', 'projects', '-test-project');
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, 'sess-1.jsonl'), makeSessionJsonl('sess-1', 'Hello world'), 'utf-8');

      const sessions = await listClaudeSessions('/test/project');
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe('sess-1');
    });
  });

  describe('showContinueExitMenu', () => {
    it('should return sessions not yet exported to Claude', async () => {
      const sessionsDir = join(tempDir, '.continue', 'sessions');
      await mkdir(sessionsDir, { recursive: true });

      const session = {
        sessionId: 'cn-1',
        title: 'Continue Session 1',
        workspaceDirectory: '/test/project',
        history: [
          { message: { role: 'user', content: 'Hello' }, contextItems: [] },
          { message: { role: 'assistant', content: 'Hi' }, contextItems: [] },
        ],
      };
      await writeFile(join(sessionsDir, 'cn-1.json'), JSON.stringify(session), 'utf-8');

      const sessions = await listContinueSessions();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe('cn-1');
    });
  });
});
