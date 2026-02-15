/**
 * Claude-on-Qwen Launch Module
 *
 * Handles the launch flow when running Claude Code backed by Qwen 2.5-Coder
 * via the SimplyCode gateway. Manages folder swizzle for session safety.
 */

import { writeFile, unlink, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import * as clack from '@clack/prompts';
import { getValidToken } from './auth.js';
import { getGatewayUrl } from './gateway-client.js';
import {
  listClaudeSessions,
} from './session-brief.js';
import type { SessionSummary } from './session-brief.js';
import {
  activateQwenSwizzle,
  deactivateQwenSwizzle,
  recoverSwizzleState,
  isClaudeRunning,
} from './swizzle.js';

// --- Constants ---

const DEFAULT_IMPORT_LIMIT = 5;
const DEFAULT_TRUNCATION_BUDGET = 100000; // ~100K chars as proxy for tokens

// --- Types ---

export interface QwenLaunchMenuResult {
  action: 'continue-last' | 'choose' | 'fresh';
  sessionIds: string[];
  resumeSessionId?: string;
}

// --- Helpers ---

function formatTimeAgo(timestamp: string): string {
  const diff = Date.now() - new Date(timestamp).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + '...';
}

// --- Launch menu ---

/**
 * Show the Claude-on-Qwen launch menu for session selection.
 */
export async function showClaudeQwenLaunchMenu(
  projectPath: string,
  importLimit = DEFAULT_IMPORT_LIMIT,
): Promise<QwenLaunchMenuResult> {
  const sessions = await listClaudeSessions(projectPath);

  if (sessions.length === 0) {
    return { action: 'fresh', sessionIds: [] };
  }

  const mostRecent = sessions[0];
  const defaultSessionIds = sessions.slice(0, importLimit).map((s) => s.sessionId);

  const choice = await clack.select({
    message: 'Choose how to start your Claude session:',
    options: [
      {
        value: 'continue-last',
        label: 'Continue last conversation',
        hint: `${formatTimeAgo(mostRecent.timestamp)}: "${truncateText(mostRecent.firstUserMessage, 50)}"`,
      },
      {
        value: 'choose',
        label: 'Choose a conversation',
      },
      {
        value: 'fresh',
        label: 'Start fresh session',
      },
    ],
  });

  if (clack.isCancel(choice)) {
    clack.cancel('Cancelled');
    process.exit(0);
  }

  if (choice === 'continue-last') {
    return {
      action: 'continue-last',
      sessionIds: defaultSessionIds,
      resumeSessionId: mostRecent.sessionId,
    };
  }

  if (choice === 'choose') {
    return await showSessionPicker(sessions, importLimit, defaultSessionIds);
  }

  // Fresh — still import sessions for /resume availability
  return { action: 'fresh', sessionIds: defaultSessionIds };
}

/**
 * Paginated session picker for Claude-on-Qwen.
 */
async function showSessionPicker(
  sessions: SessionSummary[],
  pageSize: number,
  defaultSessionIds: string[],
): Promise<QwenLaunchMenuResult> {
  let offset = 0;

  while (true) {
    const page = sessions.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < sessions.length;

    const options: Array<{ value: string; label: string; hint?: string }> = page.map((s) => ({
      value: s.sessionId,
      label: truncateText(s.firstUserMessage, 60),
      hint: formatTimeAgo(s.timestamp),
    }));

    if (hasMore) {
      options.push({ value: '__more__', label: 'Show more...' });
    }
    options.push({ value: '__fresh__', label: 'Start fresh session' });

    const choice = await clack.select({
      message: 'Choose a conversation to continue:',
      options,
    });

    if (clack.isCancel(choice)) {
      clack.cancel('Cancelled');
      process.exit(0);
    }

    if (choice === '__more__') {
      offset += pageSize;
      continue;
    }

    if (choice === '__fresh__') {
      return { action: 'fresh', sessionIds: defaultSessionIds };
    }

    // User picked a specific session — include it plus defaults
    const allIds = new Set([choice as string, ...defaultSessionIds]);
    return {
      action: 'choose',
      sessionIds: Array.from(allIds),
      resumeSessionId: choice as string,
    };
  }
}

// --- API key helper ---

async function createApiKeyHelper(): Promise<string> {
  const helperPath = join(tmpdir(), `simplycode-key-helper-${process.pid}.sh`);
  await writeFile(helperPath, `#!/bin/sh\nsimplycode --print-token\n`);
  await chmod(helperPath, 0o700);
  return helperPath;
}

// --- Launch Claude with Qwen swizzle ---

const CLI_FLAGS = ['--login', '--status', '--reset', '--help', '--continue', '--compact', '--import-limit'];

function filterArgs(args: string[]): string[] {
  const raw = args.slice(2);
  const filtered: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (CLI_FLAGS.includes(raw[i])) continue;
    if (raw[i] === '--gateway' || raw[i] === '--import-limit') { i++; continue; }
    filtered.push(raw[i]);
  }
  return filtered;
}

/**
 * Launch Claude Code backed by Qwen 2.5-Coder with folder swizzle.
 */
export async function launchClaudeQwen(
  projectPath: string,
  opts: QwenLaunchMenuResult & { importLimit?: number },
): Promise<void> {
  const gatewayUrl = await getGatewayUrl();
  const accessToken = await getValidToken();

  // Check for concurrent claude sessions
  if (await isClaudeRunning()) {
    clack.log.error('Another Claude Code session is running.');
    clack.log.info('Close the other session before launching SimplyCode.');
    process.exit(1);
  }

  // Recover from any previous crash
  await recoverSwizzleState();

  // Activate swizzle
  clack.log.step('Preparing Qwen-safe session copies...');
  await activateQwenSwizzle(projectPath, opts.sessionIds, DEFAULT_TRUNCATION_BUDGET);

  clack.log.step(`Gateway: ${gatewayUrl}`);
  clack.note(
    'Claude Code is now launching backed by Qwen 2.5-Coder.\n' +
    'Your original conversations are safely preserved.',
    'Handing over to Claude Code (SimplyCode)',
  );

  const helperPath = await createApiKeyHelper();
  const settings = JSON.stringify({ apiKeyHelper: helperPath });
  const userArgs = filterArgs(process.argv);

  const claudeArgs = ['--settings', settings, ...userArgs];
  if (opts.resumeSessionId) {
    claudeArgs.push('--resume', opts.resumeSessionId);
  }

  const child = spawn('claude', claudeArgs, {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: gatewayUrl,
    },
  });

  const cleanup = async () => {
    unlink(helperPath).catch(() => {});
    try {
      await deactivateQwenSwizzle(projectPath);
      clack.log.step('Session state restored.');
    } catch (err) {
      clack.log.warn('Failed to restore session state. Run `simplycode` again to recover.');
    }
  };

  child.on('error', async (err) => {
    await cleanup();
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      clack.log.error('Claude Code CLI not found. Install it with:');
      console.error('  npm install -g @anthropic-ai/claude-code');
    } else {
      clack.log.error(`Failed to launch Claude Code: ${err.message}`);
    }
    process.exit(1);
  });

  child.on('exit', async (code) => {
    await cleanup();
    process.exit(code ?? 0);
  });
}
