/**
 * Continue Launch Module
 *
 * Handles the Continue CLI launch flow: session selection menu,
 * session import from Claude Code, and session export on exit.
 */

import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import * as clack from '@clack/prompts';
import { getValidToken } from './auth.js';
import { getGatewayUrl } from './gateway-client.js';
import { generateContinueConfig, syncMcpServers } from './continue-config.js';
import {
  listClaudeSessions,
  listContinueSessions,
  parseClaudeSession,
  parseContinueSession,
  generateBrief,
  truncateMessages,
  createContinueSessionFile,
  trackImportedSession,
  getImportedSessions,
} from './session-brief.js';
import type { SessionSummary } from './session-brief.js';

// --- Constants ---

const DEFAULT_IMPORT_LIMIT = 5;

// --- Types ---

export interface LaunchMenuResult {
  action: 'import-last' | 'import-specific' | 'fresh';
  sessionId?: string;
  briefPath?: string;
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

// --- Session import ---

async function importClaudeSession(
  session: SessionSummary,
  maxChars = 100000,
): Promise<string> {
  const parsed = await parseClaudeSession(session.filePath);
  const { messages, truncatedCount, totalCount } = truncateMessages(parsed.messages, maxChars);

  const brief = generateBrief(messages, {
    sessionId: parsed.sessionId,
    sourcePath: session.filePath,
    sourceType: 'claude',
    cwd: parsed.cwd,
    branch: parsed.branch,
    truncated: truncatedCount > 0 ? { removedCount: truncatedCount, totalCount } : undefined,
  });

  // Write brief to a temp file for --rule injection
  const briefPath = join(tmpdir(), `sc-brief-${Date.now()}.md`);
  await writeFile(briefPath, brief, 'utf-8');

  // Create Continue session file
  const targetId = await createContinueSessionFile(brief, {
    title: truncateText(session.firstUserMessage, 60),
    workspaceDirectory: parsed.cwd,
  });

  // Track the import
  await trackImportedSession(session.sessionId, targetId, 'claude-to-continue');

  return briefPath;
}

// --- Launch menu ---

/**
 * Show the Continue launch menu for session selection.
 * Returns the selected action and optional brief path.
 */
export async function showContinueLaunchMenu(
  projectPath: string,
  importLimit = DEFAULT_IMPORT_LIMIT,
): Promise<LaunchMenuResult> {
  const sessions = await listClaudeSessions(projectPath);

  if (sessions.length === 0) {
    return { action: 'fresh' };
  }

  const mostRecent = sessions[0];

  const choice = await clack.select({
    message: 'Choose how to start your Continue session:',
    options: [
      {
        value: 'import-last',
        label: `Import last Claude conversation`,
        hint: `${formatTimeAgo(mostRecent.timestamp)}: "${truncateText(mostRecent.firstUserMessage, 50)}"`,
      },
      {
        value: 'import-specific',
        label: 'Choose a Claude conversation',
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

  if (choice === 'import-last') {
    const briefPath = await importClaudeSession(mostRecent);
    return { action: 'import-last', sessionId: mostRecent.sessionId, briefPath };
  }

  if (choice === 'import-specific') {
    return await showSessionPicker(sessions, importLimit);
  }

  return { action: 'fresh' };
}

/**
 * Paginated session picker with "Show more..." option.
 */
async function showSessionPicker(
  sessions: SessionSummary[],
  pageSize: number,
): Promise<LaunchMenuResult> {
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
      message: 'Choose a Claude conversation to import:',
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
      return { action: 'fresh' };
    }

    // User picked a specific session
    const selected = sessions.find((s) => s.sessionId === choice as string);
    if (selected) {
      const briefPath = await importClaudeSession(selected);
      return { action: 'import-specific', sessionId: selected.sessionId, briefPath };
    }

    return { action: 'fresh' };
  }
}

// --- Exit menu ---

/**
 * Show export prompt when exiting Continue.
 * Finds Continue sessions not yet exported to Claude Code and offers to export them.
 */
export async function showContinueExitMenu(
  maxExport = DEFAULT_IMPORT_LIMIT,
): Promise<void> {
  const continueSessions = await listContinueSessions();
  const imported = await getImportedSessions();

  // Find sessions not yet exported (direction: continue-to-claude)
  const exportedIds = new Set(
    imported
      .filter((i) => i.direction === 'continue-to-claude')
      .map((i) => i.sourceId),
  );

  const unexported = continueSessions
    .filter((s) => !exportedIds.has(s.sessionId))
    .slice(0, maxExport);

  if (unexported.length === 0) {
    return; // Nothing to export
  }

  const shouldExport = await clack.confirm({
    message: `Export ${unexported.length} new Continue conversation${unexported.length > 1 ? 's' : ''} to Claude Code?`,
  });

  if (clack.isCancel(shouldExport) || !shouldExport) {
    return;
  }

  for (const session of unexported) {
    try {
      const parsed = await parseContinueSession(session.filePath);
      const brief = generateBrief(parsed.messages, {
        sessionId: parsed.sessionId,
        sourcePath: session.filePath,
        sourceType: 'continue',
        cwd: parsed.cwd,
      });

      // For Claude-compatible output, we just track it — the brief can be used
      // with --prompt on next Claude launch
      await trackImportedSession(session.sessionId, session.sessionId, 'continue-to-claude');
      clack.log.success(`Exported: ${truncateText(session.title || session.firstUserMessage, 50)}`);
    } catch (err) {
      clack.log.warn(`Failed to export session ${session.sessionId}`);
    }
  }
}

// --- Launch Continue CLI ---

const CLI_FLAGS = ['--login', '--status', '--reset', '--help', '--continue', '--compact', '--import-limit'];

function filterArgs(args: string[]): string[] {
  const raw = args.slice(2);
  const filtered: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (CLI_FLAGS.includes(raw[i])) continue;
    // Flags that take a value argument
    if (raw[i] === '--gateway' || raw[i] === '--import-limit') { i++; continue; }
    filtered.push(raw[i]);
  }
  return filtered;
}

/**
 * Launch Continue CLI (cn) with SimplyCode gateway configuration.
 */
export async function launchContinueCli(opts?: {
  briefPath?: string;
  importLimit?: number;
}): Promise<void> {
  const gatewayUrl = await getGatewayUrl();
  const accessToken = await getValidToken();

  clack.log.step(`Gateway: ${gatewayUrl}`);

  // Generate Continue config and sync MCP servers
  await generateContinueConfig(gatewayUrl, accessToken);
  await syncMcpServers(process.cwd());

  clack.note(
    'Continue CLI is now launching and you will be interacting\n' +
    'with it directly.',
    'Handing over to Continue CLI',
  );

  const userArgs = filterArgs(process.argv);
  const cnArgs = [...userArgs];

  // Inject session brief as a rule if provided
  if (opts?.briefPath) {
    cnArgs.push('--rule', `file://${opts.briefPath}`);
  }

  const child = spawn('cn', cnArgs, {
    stdio: 'inherit',
    env: { ...process.env },
  });

  child.on('error', (err) => {
    if (opts?.briefPath) {
      unlink(opts.briefPath).catch(() => {});
    }
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      clack.log.error('Continue CLI (cn) not found. Install it with:');
      console.error('  npm install -g @continuedev/cli');
    } else {
      clack.log.error(`Failed to launch Continue CLI: ${err.message}`);
    }
    process.exit(1);
  });

  child.on('exit', async (code) => {
    // Clean up brief file
    if (opts?.briefPath) {
      await unlink(opts.briefPath).catch(() => {});
    }

    // Show export menu
    try {
      await showContinueExitMenu(opts?.importLimit);
    } catch {
      // Don't block exit on export errors
    }

    process.exit(code ?? 0);
  });
}
