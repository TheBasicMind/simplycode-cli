import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

// Mock dependencies
vi.mock('node:child_process');
vi.mock('../src/auth.js');
vi.mock('../src/gateway-client.js');

import { getValidToken } from '../src/auth.js';
import { getGatewayUrl } from '../src/gateway-client.js';
import { launchClaude, launchContinue } from '../src/launch.js';

describe('launch module', () => {
  const mockSpawn = spawn as unknown as MockedFunction<typeof spawn>;
  let mockChildProcess: Partial<ChildProcess>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockChildProcess = {
      on: vi.fn((event, handler) => {
        // Don't call handlers automatically
        return mockChildProcess as ChildProcess;
      }),
    };

    mockSpawn.mockReturnValue(mockChildProcess as ChildProcess);
    vi.mocked(getValidToken).mockResolvedValue('test-access-token');
    vi.mocked(getGatewayUrl).mockReturnValue('http://localhost:8080');
  });

  describe('launchClaude', () => {
    it('should spawn claude with correct env vars', async () => {
      await launchClaude();

      expect(getValidToken).toHaveBeenCalled();
      expect(mockSpawn).toHaveBeenCalledWith(
        'claude',
        [],
        expect.objectContaining({
          stdio: 'inherit',
          env: expect.objectContaining({
            ANTHROPIC_BASE_URL: 'http://localhost:8080',
            ANTHROPIC_API_KEY: 'test-access-token',
          }),
        }),
      );
    });

    it('should filter out CLI-specific flags from args', async () => {
      // Simulate process.argv
      const originalArgv = process.argv;
      process.argv = ['node', 'dist/index.js', '--login', '--status', '--reset', 'chat'];

      await launchClaude();

      expect(mockSpawn).toHaveBeenCalledWith(
        'claude',
        ['chat'], // Only 'chat' should remain
        expect.any(Object),
      );

      process.argv = originalArgv;
    });

    it('should register error and exit handlers', async () => {
      await launchClaude();

      expect(mockChildProcess.on).toHaveBeenCalledWith('error', expect.any(Function));
      expect(mockChildProcess.on).toHaveBeenCalledWith('exit', expect.any(Function));
    });
  });

  describe('launchContinue', () => {
    it('should spawn continue with correct env', async () => {
      await launchContinue();

      expect(getValidToken).toHaveBeenCalled();
      expect(mockSpawn).toHaveBeenCalledWith('continue', [], expect.any(Object));
    });

    it('should filter out --continue flag from args', async () => {
      const originalArgv = process.argv;
      process.argv = ['node', 'dist/index.js', '--continue', 'chat'];

      await launchContinue();

      expect(mockSpawn).toHaveBeenCalledWith(
        'continue',
        ['chat'], // --continue should be filtered out
        expect.any(Object),
      );

      process.argv = originalArgv;
    });
  });
});
