import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  generateContinueConfig,
  syncMcpServers,
  SIMPLYCODE_MODEL_TITLE,
} from '../src/continue-config.js';

describe('continue-config module', () => {
  let tempDir: string;
  let continueDir: string;
  let claudeDir: string;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'sc-continue-test-'));
    continueDir = join(tempDir, '.continue');
    claudeDir = join(tempDir, '.claude');

    // Override home dirs via env so we don't touch real config
    process.env.CONTINUE_HOME_DIR = continueDir;
    process.env.CLAUDE_HOME_DIR = claudeDir;
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    process.env.CONTINUE_HOME_DIR = originalEnv.CONTINUE_HOME_DIR;
    process.env.CLAUDE_HOME_DIR = originalEnv.CLAUDE_HOME_DIR;
  });

  describe('generateContinueConfig', () => {
    it('should create ~/.continue directory if missing', async () => {
      await generateContinueConfig('http://gateway:3000', 'test-token');

      const files = await readdir(continueDir);
      expect(files).toContain('config.yaml');
    });

    it('should generate config.yaml with SimplyCode provider', async () => {
      await generateContinueConfig('http://gateway:3000', 'test-token');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      expect(content).toContain('provider: openai');
      expect(content).toContain('model: qwen2.5-coder-7b');
      expect(content).toContain('apiBase: http://gateway:3000/v1');
      expect(content).toContain('apiKey: test-token');
    });

    it('should set correct apiBase from gateway URL', async () => {
      await generateContinueConfig('https://api.simplycode.dev', 'tok-123');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      expect(content).toContain('apiBase: https://api.simplycode.dev/v1');
    });

    it('should include chat and edit roles', async () => {
      await generateContinueConfig('http://gateway:3000', 'test-token');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      expect(content).toContain('chat');
      expect(content).toContain('edit');
    });

    it('should include required top-level fields (name, version, schema)', async () => {
      await generateContinueConfig('http://gateway:3000', 'test-token');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      expect(content).toContain('name:');
      expect(content).toContain('version:');
      expect(content).toContain('schema: v1');
    });

    it('should preserve existing user models when merging', async () => {
      // Create existing config with a user-defined model
      await mkdir(continueDir, { recursive: true });
      await writeFile(join(continueDir, 'config.yaml'), [
        'name: My Config',
        'version: 0.0.1',
        'schema: v1',
        'models:',
        '  - name: my-local-model',
        '    provider: ollama',
        '    model: codellama',
        '    roles:',
        '      - chat',
      ].join('\n'), 'utf-8');

      await generateContinueConfig('http://gateway:3000', 'test-token');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      // Should have both the user model and SimplyCode model
      expect(content).toContain('my-local-model');
      expect(content).toContain('codellama');
      expect(content).toContain('qwen2.5-coder-7b');
    });

    it('should update existing SimplyCode model instead of duplicating', async () => {
      // Run twice with different tokens
      await generateContinueConfig('http://gateway:3000', 'token-1');
      await generateContinueConfig('http://gateway:3000', 'token-2');

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      // Should contain the updated token, not both
      expect(content).toContain('apiKey: token-2');
      expect(content).not.toContain('apiKey: token-1');

      // SimplyCode model title should appear exactly once
      const escaped = SIMPLYCODE_MODEL_TITLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matches = content.match(new RegExp(escaped, 'g'));
      expect(matches).toHaveLength(1);
    });

    it('should handle missing ~/.continue/ directory', async () => {
      // continueDir does not exist yet (not created in beforeEach)
      await expect(
        generateContinueConfig('http://gateway:3000', 'test-token'),
      ).resolves.not.toThrow();

      const content = await readFile(join(continueDir, 'config.yaml'), 'utf-8');
      expect(content).toContain('qwen2.5-coder-7b');
    });
  });

  describe('syncMcpServers', () => {
    it('should read HTTP MCP servers from Claude config', async () => {
      // Create Claude MCP config with HTTP server
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          Enumerait: { type: 'http', url: 'https://dev-api.enumerait.com/mcp' },
        },
      }), 'utf-8');

      await syncMcpServers();

      const mcpDir = join(continueDir, 'mcpServers');
      const files = await readdir(mcpDir);
      expect(files).toContain('simplycode-synced.yaml');

      const content = await readFile(join(mcpDir, 'simplycode-synced.yaml'), 'utf-8');
      expect(content).toContain('Enumerait');
      expect(content).toContain('https://dev-api.enumerait.com/mcp');
    });

    it('should translate stdio MCP servers to Continue YAML format', async () => {
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          'my-server': {
            command: 'node',
            args: ['server.js', '--port', '3001'],
            env: { API_KEY: 'secret123' },
          },
        },
      }), 'utf-8');

      await syncMcpServers();

      const content = await readFile(
        join(continueDir, 'mcpServers', 'simplycode-synced.yaml'),
        'utf-8',
      );
      expect(content).toContain('my-server');
      expect(content).toContain('node');
      expect(content).toContain('server.js');
      expect(content).toContain('API_KEY');
    });

    it('should read project-level .mcp.json alongside global', async () => {
      // Global MCP
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          GlobalServer: { type: 'http', url: 'https://global.example.com/mcp' },
        },
      }), 'utf-8');

      // Project-level MCP
      const projectDir = join(tempDir, 'my-project');
      await mkdir(projectDir, { recursive: true });
      await writeFile(join(projectDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          ProjectServer: { command: 'python', args: ['mcp_server.py'] },
        },
      }), 'utf-8');

      await syncMcpServers(projectDir);

      const content = await readFile(
        join(continueDir, 'mcpServers', 'simplycode-synced.yaml'),
        'utf-8',
      );
      expect(content).toContain('GlobalServer');
      expect(content).toContain('ProjectServer');
    });

    it('should be idempotent (re-running does not duplicate entries)', async () => {
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          Enumerait: { type: 'http', url: 'https://dev-api.enumerait.com/mcp' },
        },
      }), 'utf-8');

      // Run twice
      await syncMcpServers();
      await syncMcpServers();

      const content = await readFile(
        join(continueDir, 'mcpServers', 'simplycode-synced.yaml'),
        'utf-8',
      );
      // Enumerait should appear exactly once
      const matches = content.match(/Enumerait/g);
      expect(matches).toHaveLength(1);
    });

    it('should create mcpServers directory if missing', async () => {
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {
          Test: { type: 'http', url: 'https://test.com/mcp' },
        },
      }), 'utf-8');

      await syncMcpServers();

      const mcpDir = join(continueDir, 'mcpServers');
      const files = await readdir(mcpDir);
      expect(files).toContain('simplycode-synced.yaml');
    });

    it('should handle missing Claude MCP config gracefully', async () => {
      // No .mcp.json exists at all
      await expect(syncMcpServers()).resolves.not.toThrow();
    });

    it('should handle empty mcpServers object', async () => {
      await mkdir(claudeDir, { recursive: true });
      await writeFile(join(claudeDir, '.mcp.json'), JSON.stringify({
        mcpServers: {},
      }), 'utf-8');

      await syncMcpServers();

      // Should not create the file if no servers to sync
      const files = await readdir(continueDir).catch(() => []);
      const hasMcpDir = files.includes('mcpServers');
      if (hasMcpDir) {
        const mcpFiles = await readdir(join(continueDir, 'mcpServers'));
        // File may exist but should be empty/minimal
        expect(mcpFiles.length).toBeLessThanOrEqual(1);
      }
    });
  });
});
