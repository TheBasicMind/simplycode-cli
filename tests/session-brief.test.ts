import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseClaudeSession,
  parseContinueSession,
  generateBrief,
  truncateMessages,
  truncateJsonlFile,
  createContinueSessionFile,
  listClaudeSessions,
  listContinueSessions,
  trackImportedSession,
  getImportedSessions,
} from '../src/session-brief.js';
import type { ParsedMessage, SessionSummary } from '../src/session-brief.js';

// --- Test fixtures ---

function makeClaudeJsonl(messages: Array<{
  type: string;
  content?: string;
  toolName?: string;
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  sessionId?: string;
  subtype?: string;
}>): string {
  const lines: string[] = [];
  for (const msg of messages) {
    if (msg.type === 'user') {
      lines.push(JSON.stringify({
        type: 'user',
        uuid: msg.uuid || `user-${lines.length}`,
        parentUuid: msg.parentUuid ?? null,
        sessionId: msg.sessionId || 'test-session',
        timestamp: msg.timestamp || '2026-02-15T10:00:00.000Z',
        cwd: '/test/project',
        isSidechain: false,
        message: { role: 'user', content: msg.content || '' },
      }));
    } else if (msg.type === 'assistant') {
      const content = msg.toolName
        ? [
            { type: 'text', text: msg.content || '' },
            { type: 'tool_use', id: 'tool-1', name: msg.toolName, input: {} },
          ]
        : [{ type: 'text', text: msg.content || '' }];
      lines.push(JSON.stringify({
        type: 'assistant',
        uuid: msg.uuid || `asst-${lines.length}`,
        parentUuid: msg.parentUuid ?? null,
        sessionId: msg.sessionId || 'test-session',
        timestamp: msg.timestamp || '2026-02-15T10:00:01.000Z',
        cwd: '/test/project',
        isSidechain: false,
        message: { role: 'assistant', content },
      }));
    } else if (msg.type === 'system') {
      lines.push(JSON.stringify({
        type: 'system',
        subtype: msg.subtype || 'local_command',
        uuid: msg.uuid || `sys-${lines.length}`,
        parentUuid: msg.parentUuid ?? null,
        sessionId: msg.sessionId || 'test-session',
        timestamp: msg.timestamp || '2026-02-15T10:00:00.000Z',
        content: msg.content || '',
      }));
    } else if (msg.type === 'file-history-snapshot') {
      lines.push(JSON.stringify({ type: 'file-history-snapshot', messageId: 'snap-1', snapshot: {} }));
    } else if (msg.type === 'progress') {
      lines.push(JSON.stringify({
        type: 'progress',
        uuid: `prog-${lines.length}`,
        parentUuid: msg.parentUuid ?? null,
        content: { type: 'tool_progress' },
      }));
    }
  }
  return lines.join('\n') + '\n';
}

function makeContinueSession(history: Array<{
  role: string;
  content: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
}>): object {
  return {
    sessionId: 'continue-session-1',
    title: 'Test Continue Session',
    workspaceDirectory: '/test/project',
    history: history.map((item) => ({
      message: {
        role: item.role,
        content: item.content,
        ...(item.toolCalls ? {
          toolCalls: item.toolCalls.map((tc) => ({
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
            type: 'function',
          })),
        } : {}),
      },
      contextItems: [],
    })),
    usage: { totalCost: 0, promptTokens: 0, completionTokens: 0 },
  };
}

// --- Tests ---

describe('session-brief module', () => {
  let tempDir: string;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'sc-session-test-'));
    process.env.SIMPLYCODE_CONFIG_DIR = join(tempDir, '.simplycode');
    process.env.CONTINUE_HOME_DIR = join(tempDir, '.continue');
    process.env.CLAUDE_HOME_DIR = join(tempDir, '.claude');
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    process.env.SIMPLYCODE_CONFIG_DIR = originalEnv.SIMPLYCODE_CONFIG_DIR;
    process.env.CONTINUE_HOME_DIR = originalEnv.CONTINUE_HOME_DIR;
    process.env.CLAUDE_HOME_DIR = originalEnv.CLAUDE_HOME_DIR;
  });

  // --- Claude JSONL parsing ---

  describe('parseClaudeSession', () => {
    it('should parse user and assistant messages from JSONL', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Hello world', uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'Hi there!', uuid: 'a1', parentUuid: 'u1' },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0].role).toBe('user');
      expect(result.messages[0].content).toBe('Hello world');
      expect(result.messages[1].role).toBe('assistant');
      expect(result.messages[1].content).toBe('Hi there!');
    });

    it('should extract tool action summaries from assistant messages', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Read the file', uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'Let me read that.', toolName: 'Read', uuid: 'a1', parentUuid: 'u1' },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages[1].toolNames).toContain('Read');
    });

    it('should skip system messages', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'system', content: 'system init', uuid: 's1', parentUuid: null },
        { type: 'user', content: 'Hello', uuid: 'u1', parentUuid: 's1' },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].role).toBe('user');
    });

    it('should skip file-history-snapshot entries', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'file-history-snapshot' },
        { type: 'user', content: 'Hello', uuid: 'u1', parentUuid: null },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages).toHaveLength(1);
    });

    it('should skip progress entries', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Hello', uuid: 'u1', parentUuid: null },
        { type: 'progress', parentUuid: 'u1' },
        { type: 'assistant', content: 'Done', uuid: 'a1', parentUuid: 'u1' },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages).toHaveLength(2);
    });

    it('should extract sessionId and cwd', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Hi', uuid: 'u1', parentUuid: null, sessionId: 'sess-abc' },
      ]);
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, jsonl, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.sessionId).toBe('sess-abc');
      expect(result.cwd).toBe('/test/project');
    });

    it('should handle malformed JSONL lines gracefully', async () => {
      const content = '{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"s","timestamp":"2026-02-15T10:00:00Z","cwd":"/test","message":{"role":"user","content":"Hello"}}\n' +
        'THIS IS NOT JSON\n' +
        '{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"s","timestamp":"2026-02-15T10:00:01Z","cwd":"/test","message":{"role":"assistant","content":[{"type":"text","text":"World"}]}}\n';
      const filePath = join(tempDir, 'session.jsonl');
      await writeFile(filePath, content, 'utf-8');

      const result = await parseClaudeSession(filePath);
      expect(result.messages).toHaveLength(2);
    });
  });

  // --- Continue JSON parsing ---

  describe('parseContinueSession', () => {
    it('should parse Continue session history', async () => {
      const session = makeContinueSession([
        { role: 'user', content: 'Fix the bug' },
        { role: 'assistant', content: 'I found the issue in line 42.' },
      ]);
      const filePath = join(tempDir, 'session.json');
      await writeFile(filePath, JSON.stringify(session), 'utf-8');

      const result = await parseContinueSession(filePath);
      expect(result.messages).toHaveLength(2);
      expect(result.messages[0].role).toBe('user');
      expect(result.messages[0].content).toBe('Fix the bug');
      expect(result.messages[1].role).toBe('assistant');
      expect(result.title).toBe('Test Continue Session');
    });

    it('should summarise tool calls in assistant messages', async () => {
      const session = makeContinueSession([
        { role: 'user', content: 'Read the file' },
        {
          role: 'assistant',
          content: 'Let me read that.',
          toolCalls: [{ name: 'readFileTool', args: { path: '/foo/bar.ts' } }],
        },
      ]);
      const filePath = join(tempDir, 'session.json');
      await writeFile(filePath, JSON.stringify(session), 'utf-8');

      const result = await parseContinueSession(filePath);
      expect(result.messages[1].toolNames).toContain('readFileTool');
    });

    it('should extract sessionId and cwd', async () => {
      const session = makeContinueSession([{ role: 'user', content: 'Hi' }]);
      const filePath = join(tempDir, 'session.json');
      await writeFile(filePath, JSON.stringify(session), 'utf-8');

      const result = await parseContinueSession(filePath);
      expect(result.sessionId).toBe('continue-session-1');
      expect(result.cwd).toBe('/test/project');
    });
  });

  // --- Brief generation ---

  describe('generateBrief', () => {
    it('should generate structured markdown with session metadata', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'Hello', timestamp: '2026-02-15T10:00:00Z' },
        { role: 'assistant', content: 'Hi there!', timestamp: '2026-02-15T10:00:01Z' },
      ];

      const brief = generateBrief(messages, {
        sessionId: 'test-123',
        sourcePath: '/path/to/session.jsonl',
        sourceType: 'claude',
      });

      expect(brief).toContain('# Imported Session from Claude Code');
      expect(brief).toContain('test-123');
      expect(brief).toContain('Turn 1 (User)');
      expect(brief).toContain('Hello');
      expect(brief).toContain('Turn 1 (Assistant)');
      expect(brief).toContain('Hi there!');
    });

    it('should include truncation notice when truncated', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'Remaining message' },
      ];

      const brief = generateBrief(messages, {
        sessionId: 'test-123',
        sourcePath: '/path/to/session.jsonl',
        sourceType: 'claude',
        truncated: { removedCount: 10, totalCount: 12 },
      });

      expect(brief).toContain('Truncation Notice');
      expect(brief).toContain('10');
      expect(brief).toContain('12');
      expect(brief).toContain('/path/to/session.jsonl');
      expect(brief).toContain('128K');
    });

    it('should use Continue header for Continue source', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'Hi' },
      ];

      const brief = generateBrief(messages, {
        sessionId: 'cn-1',
        sourcePath: '/path/to/session.json',
        sourceType: 'continue',
      });

      expect(brief).toContain('# Imported Session from Continue');
    });

    it('should include tool names in assistant turns', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'Read the config' },
        { role: 'assistant', content: 'Let me check.', toolNames: ['Read', 'Grep'] },
      ];

      const brief = generateBrief(messages, {
        sessionId: 'test-1',
        sourcePath: '/path',
        sourceType: 'claude',
      });

      expect(brief).toContain('**Tools used:** Read, Grep');
    });
  });

  // --- Message truncation ---

  describe('truncateMessages', () => {
    it('should not truncate when within budget', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'Short message' },
        { role: 'assistant', content: 'Short reply' },
      ];

      const result = truncateMessages(messages, 100000);
      expect(result.messages).toHaveLength(2);
      expect(result.truncatedCount).toBe(0);
    });

    it('should remove oldest messages first', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'A'.repeat(500) },
        { role: 'assistant', content: 'B'.repeat(500) },
        { role: 'user', content: 'C'.repeat(500) },
        { role: 'assistant', content: 'D'.repeat(500) },
      ];

      const result = truncateMessages(messages, 1200);
      expect(result.truncatedCount).toBeGreaterThan(0);
      // Most recent messages should be preserved
      expect(result.messages[result.messages.length - 1].content).toBe('D'.repeat(500));
    });

    it('should return totalCount matching original length', () => {
      const messages: ParsedMessage[] = [
        { role: 'user', content: 'A'.repeat(1000) },
        { role: 'assistant', content: 'B'.repeat(1000) },
        { role: 'user', content: 'C'.repeat(1000) },
      ];

      const result = truncateMessages(messages, 1500);
      expect(result.totalCount).toBe(3);
    });
  });

  // --- JSONL truncation (for swizzle) ---

  describe('truncateJsonlFile', () => {
    it('should truncate JSONL from the beginning', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'A'.repeat(500), uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'B'.repeat(500), uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', content: 'C'.repeat(500), uuid: 'u2', parentUuid: 'a1' },
        { type: 'assistant', content: 'D'.repeat(500), uuid: 'a2', parentUuid: 'u2' },
      ]);
      const inputPath = join(tempDir, 'input.jsonl');
      const outputPath = join(tempDir, 'output.jsonl');
      await writeFile(inputPath, jsonl, 'utf-8');

      const result = await truncateJsonlFile(inputPath, outputPath, 1500);
      expect(result.truncated).toBe(true);
      expect(result.removedCount).toBeGreaterThan(0);

      const output = await readFile(outputPath, 'utf-8');
      const lines = output.trim().split('\n').filter(Boolean);
      // Most recent messages should remain
      const lastLine = JSON.parse(lines[lines.length - 1]);
      expect(lastLine.message?.content?.[0]?.text || lastLine.message?.content).toContain('D'.repeat(100));
    });

    it('should set parentUuid to null on first remaining message', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'A'.repeat(500), uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'B'.repeat(500), uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', content: 'C'.repeat(100), uuid: 'u2', parentUuid: 'a1' },
        { type: 'assistant', content: 'D'.repeat(100), uuid: 'a2', parentUuid: 'u2' },
      ]);
      const inputPath = join(tempDir, 'input.jsonl');
      const outputPath = join(tempDir, 'output.jsonl');
      await writeFile(inputPath, jsonl, 'utf-8');

      await truncateJsonlFile(inputPath, outputPath, 800);

      const output = await readFile(outputPath, 'utf-8');
      const lines = output.trim().split('\n').filter(Boolean);
      const firstMsg = JSON.parse(lines[0]);
      expect(firstMsg.parentUuid).toBeNull();
    });

    it('should not truncate when within budget', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Short', uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'Reply', uuid: 'a1', parentUuid: 'u1' },
      ]);
      const inputPath = join(tempDir, 'input.jsonl');
      const outputPath = join(tempDir, 'output.jsonl');
      await writeFile(inputPath, jsonl, 'utf-8');

      const result = await truncateJsonlFile(inputPath, outputPath, 100000);
      expect(result.truncated).toBe(false);
      expect(result.removedCount).toBe(0);
    });

    it('should preserve non-conversation entries (snapshots, system)', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'system', content: 'init', uuid: 's1', parentUuid: null },
        { type: 'file-history-snapshot' },
        { type: 'user', content: 'A'.repeat(500), uuid: 'u1', parentUuid: 's1' },
        { type: 'assistant', content: 'B'.repeat(500), uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', content: 'Short msg', uuid: 'u2', parentUuid: 'a1' },
        { type: 'assistant', content: 'Short reply', uuid: 'a2', parentUuid: 'u2' },
      ]);
      const inputPath = join(tempDir, 'input.jsonl');
      const outputPath = join(tempDir, 'output.jsonl');
      await writeFile(inputPath, jsonl, 'utf-8');

      // Budget that forces truncation of the long messages
      await truncateJsonlFile(inputPath, outputPath, 500);

      const output = await readFile(outputPath, 'utf-8');
      // System and snapshot entries should still be present
      expect(output).toContain('"type":"system"');
      expect(output).toContain('"type":"file-history-snapshot"');
    });

    it('should produce valid JSONL output', async () => {
      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'Hello', uuid: 'u1', parentUuid: null },
        { type: 'assistant', content: 'World', uuid: 'a1', parentUuid: 'u1' },
      ]);
      const inputPath = join(tempDir, 'input.jsonl');
      const outputPath = join(tempDir, 'output.jsonl');
      await writeFile(inputPath, jsonl, 'utf-8');

      await truncateJsonlFile(inputPath, outputPath, 100000);

      const output = await readFile(outputPath, 'utf-8');
      const lines = output.trim().split('\n');
      for (const line of lines) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
    });
  });

  // --- Continue session file creation ---

  describe('createContinueSessionFile', () => {
    it('should create valid Continue session JSON', async () => {
      const continueDir = join(tempDir, '.continue', 'sessions');
      await mkdir(continueDir, { recursive: true });

      const sessionId = await createContinueSessionFile(
        '# Test Brief\n\nSome content here.',
        { title: 'Imported Session', workspaceDirectory: '/test/project' },
      );

      expect(sessionId).toBeTruthy();

      const filePath = join(continueDir, `${sessionId}.json`);
      const content = JSON.parse(await readFile(filePath, 'utf-8'));
      expect(content.sessionId).toBe(sessionId);
      expect(content.title).toContain('Imported');
      expect(content.workspaceDirectory).toBe('/test/project');
      expect(content.history).toHaveLength(1);
      expect(content.history[0].message.role).toBe('user');
      expect(content.history[0].message.content).toContain('Test Brief');
    });

    it('should include [Imported from Claude Code] prefix', async () => {
      const continueDir = join(tempDir, '.continue', 'sessions');
      await mkdir(continueDir, { recursive: true });

      const sessionId = await createContinueSessionFile(
        '# Imported Session from Claude Code\n\nContent.',
        { title: 'Test', workspaceDirectory: '/test' },
      );

      const filePath = join(continueDir, `${sessionId}.json`);
      const content = JSON.parse(await readFile(filePath, 'utf-8'));
      expect(content.history[0].message.content).toContain('Imported Session from Claude Code');
    });
  });

  // --- Session listing ---

  describe('listClaudeSessions', () => {
    it('should list Claude sessions with metadata', async () => {
      const claudeDir = join(tempDir, '.claude', 'projects', '-test-project');
      await mkdir(claudeDir, { recursive: true });

      const jsonl = makeClaudeJsonl([
        { type: 'user', content: 'First message of session', uuid: 'u1', parentUuid: null, sessionId: 'sess-1' },
        { type: 'assistant', content: 'Reply', uuid: 'a1', parentUuid: 'u1', sessionId: 'sess-1' },
      ]);
      await writeFile(join(claudeDir, 'sess-1.jsonl'), jsonl, 'utf-8');

      const sessions = await listClaudeSessions('/test/project');
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe('sess-1');
      expect(sessions[0].firstUserMessage).toContain('First message');
    });

    it('should sort by most recent first', async () => {
      const claudeDir = join(tempDir, '.claude', 'projects', '-test-project');
      await mkdir(claudeDir, { recursive: true });

      // Create two sessions with different timestamps
      const jsonl1 = makeClaudeJsonl([
        { type: 'user', content: 'Older session', uuid: 'u1', parentUuid: null, sessionId: 'old' },
      ]);
      const jsonl2 = makeClaudeJsonl([
        { type: 'user', content: 'Newer session', uuid: 'u1', parentUuid: null, sessionId: 'new' },
      ]);
      await writeFile(join(claudeDir, 'old.jsonl'), jsonl1, 'utf-8');
      // Ensure different mtime
      await new Promise((r) => setTimeout(r, 50));
      await writeFile(join(claudeDir, 'new.jsonl'), jsonl2, 'utf-8');

      const sessions = await listClaudeSessions('/test/project');
      expect(sessions[0].sessionId).toBe('new');
      expect(sessions[1].sessionId).toBe('old');
    });

    it('should return empty array when no sessions exist', async () => {
      const sessions = await listClaudeSessions('/nonexistent/project');
      expect(sessions).toEqual([]);
    });
  });

  describe('listContinueSessions', () => {
    it('should list Continue sessions with metadata', async () => {
      const sessionsDir = join(tempDir, '.continue', 'sessions');
      await mkdir(sessionsDir, { recursive: true });

      const session = makeContinueSession([
        { role: 'user', content: 'Hello from Continue' },
        { role: 'assistant', content: 'Hi back' },
      ]);
      await writeFile(join(sessionsDir, 'cont-1.json'), JSON.stringify(session), 'utf-8');

      const sessions = await listContinueSessions();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe('continue-session-1');
      expect(sessions[0].title).toBe('Test Continue Session');
    });

    it('should return empty array when no sessions exist', async () => {
      const sessions = await listContinueSessions();
      expect(sessions).toEqual([]);
    });
  });

  // --- Import tracking ---

  describe('trackImportedSession / getImportedSessions', () => {
    it('should track and retrieve imported sessions', async () => {
      await trackImportedSession('source-1', 'target-1', 'claude-to-continue');

      const imported = await getImportedSessions();
      expect(imported).toHaveLength(1);
      expect(imported[0].sourceId).toBe('source-1');
      expect(imported[0].targetId).toBe('target-1');
      expect(imported[0].direction).toBe('claude-to-continue');
    });

    it('should not duplicate entries for same sourceId and direction', async () => {
      await trackImportedSession('source-1', 'target-1', 'claude-to-continue');
      await trackImportedSession('source-1', 'target-2', 'claude-to-continue');

      const imported = await getImportedSessions();
      // Should update, not duplicate
      const matching = imported.filter((i) => i.sourceId === 'source-1' && i.direction === 'claude-to-continue');
      expect(matching).toHaveLength(1);
      expect(matching[0].targetId).toBe('target-2');
    });

    it('should handle missing tracking file gracefully', async () => {
      const imported = await getImportedSessions();
      expect(imported).toEqual([]);
    });
  });
});
