/**
 * Session Brief Module
 *
 * Core engine for session listing and bidirectional session portability
 * between Claude Code and Continue.
 */

import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { getConfigDir, ensureConfigDir } from './config.js';

// --- Types ---

export interface ParsedMessage {
  role: 'user' | 'assistant';
  content: string;
  toolNames?: string[];
  timestamp?: string;
}

export interface ParsedSession {
  messages: ParsedMessage[];
  sessionId: string;
  cwd: string;
  branch?: string;
  title?: string;
}

export interface SessionSummary {
  sessionId: string;
  firstUserMessage: string;
  timestamp: string;
  title?: string;
  filePath: string;
}

export interface ImportedSessionEntry {
  sourceId: string;
  targetId: string;
  direction: string;
  timestamp: string;
}

interface BriefOptions {
  sessionId: string;
  sourcePath: string;
  sourceType: 'claude' | 'continue';
  cwd?: string;
  branch?: string;
}

// --- Directory helpers ---

function getContinueHomeDir(): string {
  return process.env.CONTINUE_HOME_DIR || join(homedir(), '.continue');
}

function getClaudeHomeDir(): string {
  return process.env.CLAUDE_HOME_DIR || join(homedir(), '.claude');
}

/**
 * Encode a project path the way Claude Code does for its projects directory.
 * /Users/foo/bar → -Users-foo-bar
 */
function encodeProjectPath(projectPath: string): string {
  return projectPath.replace(/\//g, '-');
}

// --- Claude JSONL parsing ---

interface ClaudeJsonlEntry {
  type: string;
  subtype?: string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  isSidechain?: boolean;
  message?: {
    role: string;
    content: string | Array<{ type: string; text?: string; name?: string; id?: string }>;
  };
  [key: string]: unknown;
}

/**
 * Parse a Claude Code JSONL session file into structured messages.
 */
export async function parseClaudeSession(jsonlPath: string): Promise<ParsedSession> {
  const content = await readFile(jsonlPath, 'utf-8');
  const lines = content.split('\n').filter((l) => l.trim());

  const messages: ParsedMessage[] = [];
  let sessionId = '';
  let cwd = '';
  let branch: string | undefined;

  for (const line of lines) {
    let entry: ClaudeJsonlEntry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // Skip malformed lines
    }

    // Extract session metadata from first applicable entry
    if (!sessionId && entry.sessionId) sessionId = entry.sessionId;
    if (!cwd && entry.cwd) cwd = entry.cwd;
    if (!branch && entry.gitBranch) branch = entry.gitBranch;

    // Only process user and assistant messages
    if (entry.type === 'user' && entry.message) {
      const msg = entry.message;
      const text = typeof msg.content === 'string'
        ? msg.content
        : msg.content?.filter((b) => b.type === 'text').map((b) => b.text).join('\n') || '';

      messages.push({
        role: 'user',
        content: text,
        timestamp: entry.timestamp,
      });
    } else if (entry.type === 'assistant' && entry.message) {
      const msg = entry.message;
      const contentBlocks = Array.isArray(msg.content) ? msg.content : [];
      const text = contentBlocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const toolNames = contentBlocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => b.name!)
        .filter(Boolean);

      messages.push({
        role: 'assistant',
        content: text,
        toolNames: toolNames.length > 0 ? toolNames : undefined,
        timestamp: entry.timestamp,
      });
    }
    // Skip: system, file-history-snapshot, progress, and all other types
  }

  // Fall back to filename for sessionId if not found in entries
  if (!sessionId) {
    sessionId = basename(jsonlPath, '.jsonl');
  }

  return { messages, sessionId, cwd, branch };
}

// --- Continue JSON parsing ---

interface ContinueHistoryItem {
  message: {
    role: string;
    content: string;
    toolCalls?: Array<{
      function?: { name: string; arguments?: string };
      type?: string;
    }>;
  };
  contextItems?: unknown[];
}

interface ContinueSessionFile {
  sessionId: string;
  title: string;
  workspaceDirectory: string;
  history: ContinueHistoryItem[];
  usage?: unknown;
}

/**
 * Parse a Continue session JSON file into structured messages.
 */
export async function parseContinueSession(jsonPath: string): Promise<ParsedSession> {
  const content = await readFile(jsonPath, 'utf-8');
  const session = JSON.parse(content) as ContinueSessionFile;

  const messages: ParsedMessage[] = [];

  for (const item of session.history) {
    const msg = item.message;
    const role = msg.role as 'user' | 'assistant';
    if (role !== 'user' && role !== 'assistant') continue;

    const toolNames = msg.toolCalls
      ?.map((tc) => tc.function?.name)
      .filter(Boolean) as string[] | undefined;

    messages.push({
      role,
      content: msg.content,
      toolNames: toolNames && toolNames.length > 0 ? toolNames : undefined,
    });
  }

  return {
    messages,
    sessionId: session.sessionId,
    cwd: session.workspaceDirectory,
    title: session.title,
  };
}

// --- Brief generation ---

/**
 * Generate a structured markdown Session Brief from parsed messages.
 */
export function generateBrief(messages: ParsedMessage[], opts: BriefOptions): string {
  const sourceLabel = opts.sourceType === 'claude' ? 'Claude Code' : 'Continue';
  const lines: string[] = [];

  lines.push(`# Imported Session from ${sourceLabel}`);
  lines.push('');
  lines.push('> This session was imported from a ' + sourceLabel + ' conversation. It is provided');
  lines.push('> as context for continuing the work — not a literal conversation to replay.');
  lines.push('');

  // Session metadata
  lines.push('## Session Info');
  lines.push(`- **Source:** ${sourceLabel} session \`${opts.sessionId}\``);
  if (opts.cwd) lines.push(`- **Project:** ${opts.cwd}`);
  if (opts.branch) lines.push(`- **Branch:** ${opts.branch}`);
  lines.push(`- **Imported:** ${new Date().toISOString()}`);
  lines.push('');

  // Conversation turns
  lines.push('## Conversation');
  lines.push('');

  let turnNum = 1;
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];
    const roleLabel = msg.role === 'user' ? 'User' : 'Assistant';
    lines.push(`### Turn ${turnNum} (${roleLabel})`);
    lines.push(msg.content);

    if (msg.toolNames && msg.toolNames.length > 0) {
      lines.push(`\n**Tools used:** ${msg.toolNames.join(', ')}`);
    }

    lines.push('');

    // Advance turn number only after a user+assistant pair
    if (msg.role === 'assistant') {
      turnNum++;
    } else if (i + 1 < messages.length && messages[i + 1].role === 'user') {
      // Two consecutive user messages — increment turn
      turnNum++;
    }
    i++;
  }

  return lines.join('\n');
}

// --- Continue session file creation ---

/**
 * Create a Continue session file containing a single message with the Session Brief.
 * Returns the generated session UUID.
 */
export async function createContinueSessionFile(
  brief: string,
  metadata: { title: string; workspaceDirectory: string },
): Promise<string> {
  const continueDir = getContinueHomeDir();
  const sessionsDir = join(continueDir, 'sessions');
  await mkdir(sessionsDir, { recursive: true });

  const sessionId = randomUUID();
  const session: ContinueSessionFile = {
    sessionId,
    title: `[Imported] ${metadata.title}`,
    workspaceDirectory: metadata.workspaceDirectory,
    history: [
      {
        message: {
          role: 'user',
          content: brief,
        },
        contextItems: [],
      },
    ],
  };

  await writeFile(
    join(sessionsDir, `${sessionId}.json`),
    JSON.stringify(session, null, 2),
    'utf-8',
  );

  return sessionId;
}

// --- Session listing ---

/**
 * List Claude Code sessions for a given project, sorted by most recent first.
 */
export async function listClaudeSessions(projectPath: string): Promise<SessionSummary[]> {
  const claudeDir = getClaudeHomeDir();
  const encoded = encodeProjectPath(projectPath);
  const projectDir = join(claudeDir, 'projects', encoded);

  let files: string[];
  try {
    files = await readdir(projectDir);
  } catch {
    return [];
  }

  const jsonlFiles = files.filter((f) => f.endsWith('.jsonl'));
  const summaries: SessionSummary[] = [];

  for (const file of jsonlFiles) {
    const filePath = join(projectDir, file);
    try {
      const fileStat = await stat(filePath);
      const sessionId = basename(file, '.jsonl');

      // Read first few lines to get first user message
      const content = await readFile(filePath, 'utf-8');
      const lines = content.split('\n').filter((l) => l.trim());
      let firstUserMessage = '';
      let timestamp = fileStat.mtime.toISOString();

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (entry.type === 'user' && entry.message?.content) {
            const msgContent = entry.message.content;
            firstUserMessage = typeof msgContent === 'string'
              ? msgContent.slice(0, 100)
              : 'Complex message';
            if (entry.timestamp) timestamp = entry.timestamp;
            break;
          }
        } catch {
          continue;
        }
      }

      summaries.push({
        sessionId,
        firstUserMessage: firstUserMessage || '(empty session)',
        timestamp,
        filePath,
      });
    } catch {
      continue;
    }
  }

  // Sort by mtime descending (most recent first)
  summaries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  return summaries;
}

/**
 * List Continue sessions, sorted by most recent first.
 */
export async function listContinueSessions(): Promise<SessionSummary[]> {
  const continueDir = getContinueHomeDir();
  const sessionsDir = join(continueDir, 'sessions');

  let files: string[];
  try {
    files = await readdir(sessionsDir);
  } catch {
    return [];
  }

  const jsonFiles = files.filter((f) => f.endsWith('.json'));
  const summaries: SessionSummary[] = [];

  for (const file of jsonFiles) {
    const filePath = join(sessionsDir, file);
    try {
      const fileStat = await stat(filePath);
      const content = await readFile(filePath, 'utf-8');
      const session = JSON.parse(content) as ContinueSessionFile;

      let firstUserMessage = '';
      for (const item of session.history) {
        if (item.message.role === 'user') {
          firstUserMessage = item.message.content.slice(0, 100);
          break;
        }
      }

      summaries.push({
        sessionId: session.sessionId,
        firstUserMessage: firstUserMessage || '(empty session)',
        timestamp: fileStat.mtime.toISOString(),
        title: session.title,
        filePath,
      });
    } catch {
      continue;
    }
  }

  summaries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  return summaries;
}

// --- Import tracking ---

const IMPORTED_SESSIONS_FILE = 'imported-sessions.json';

/**
 * Track a session import to prevent re-importing.
 */
export async function trackImportedSession(
  sourceId: string,
  targetId: string,
  direction: string,
): Promise<void> {
  await ensureConfigDir();
  const filePath = join(getConfigDir(), IMPORTED_SESSIONS_FILE);

  let entries: ImportedSessionEntry[] = [];
  try {
    const content = await readFile(filePath, 'utf-8');
    entries = JSON.parse(content);
  } catch {
    // File doesn't exist yet
  }

  // Update existing entry for same sourceId+direction, or append
  const existingIndex = entries.findIndex(
    (e) => e.sourceId === sourceId && e.direction === direction,
  );

  const entry: ImportedSessionEntry = {
    sourceId,
    targetId,
    direction,
    timestamp: new Date().toISOString(),
  };

  if (existingIndex >= 0) {
    entries[existingIndex] = entry;
  } else {
    entries.push(entry);
  }

  await writeFile(filePath, JSON.stringify(entries, null, 2), 'utf-8');
}

/**
 * Get all tracked imported sessions.
 */
export async function getImportedSessions(): Promise<ImportedSessionEntry[]> {
  const filePath = join(getConfigDir(), IMPORTED_SESSIONS_FILE);
  try {
    const content = await readFile(filePath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return [];
  }
}
