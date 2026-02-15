/**
 * Config Module
 *
 * File I/O for credentials and preferences in ~/.simplycode/
 */

import { mkdir, readFile, writeFile, unlink, chmod, access } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { constants } from 'node:fs';
import type { StoredCredentials, Preferences, CliConfig } from './types.js';

export function getConfigDir(): string {
  return process.env.SIMPLYCODE_CONFIG_DIR || join(homedir(), '.simplycode');
}

export async function ensureConfigDir(): Promise<void> {
  const dir = getConfigDir();
  await mkdir(dir, { recursive: true });
}

async function readJsonFile<T>(filename: string): Promise<T | null> {
  try {
    const filePath = join(getConfigDir(), filename);
    const content = await readFile(filePath, 'utf-8');
    return JSON.parse(content) as T;
  } catch (error) {
    // File doesn't exist or corrupt JSON
    return null;
  }
}

async function writeJsonFile<T>(filename: string, data: T, secure = false): Promise<void> {
  await ensureConfigDir();
  const filePath = join(getConfigDir(), filename);
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
  if (secure) {
    await chmod(filePath, 0o600);
  }
}

async function deleteFile(filename: string): Promise<void> {
  try {
    const filePath = join(getConfigDir(), filename);
    await unlink(filePath);
  } catch (error) {
    // File doesn't exist, ignore
  }
}

// Credentials

export async function readCredentials(): Promise<StoredCredentials | null> {
  return readJsonFile<StoredCredentials>('credentials.json');
}

export async function writeCredentials(creds: StoredCredentials): Promise<void> {
  await writeJsonFile('credentials.json', creds, true);
}

export async function deleteCredentials(): Promise<void> {
  await deleteFile('credentials.json');
}

// Preferences

export async function readPreferences(): Promise<Preferences | null> {
  return readJsonFile<Preferences>('preferences.json');
}

export async function writePreferences(prefs: Preferences): Promise<void> {
  await writeJsonFile('preferences.json', prefs);
}

export async function deletePreferences(): Promise<void> {
  await deleteFile('preferences.json');
}

// Config (gateway URL, connection settings — persists before login)

export async function readConfig(): Promise<CliConfig | null> {
  return readJsonFile<CliConfig>('config.json');
}

export async function writeConfig(config: CliConfig): Promise<void> {
  await writeJsonFile('config.json', config);
}

// CLAUDE.md Context Management

const CONTEXT_GUARD_MARKER = '## SimplyCode Context Management';
const CONTEXT_GUARD_BLOCK = `
## SimplyCode Context Management
You are running on the SimplyCode platform using Qwen 2.5-Coder as the backend model.

When you see "SC_CONTEXT_WARNING" in a response, immediately alert the user that they
should run /compact to avoid context overflow. Qwen 2.5-Coder has a 128K context limit.

When you see "SC_CONTEXT_CRITICAL" in a response, immediately run \`simplycode --compact\`
using the Bash tool. This will display a critical warning. Do not continue working until
the user confirms they have run /compact.

Model switching is not available on SimplyCode. All requests are served by Qwen 2.5-Coder.
If the user tries /model, explain this and tell them to exit SimplyCode and run \`claude\`
directly with their own Anthropic API key if they need a different model.
`;

function getClaudeMdPath(): string {
  return join(homedir(), '.claude', 'CLAUDE.md');
}

/**
 * Check whether the SimplyCode context management block is already
 * present in ~/.claude/CLAUDE.md.
 */
export async function hasContextGuardInstructions(): Promise<boolean> {
  try {
    const content = await readFile(getClaudeMdPath(), 'utf-8');
    return content.includes(CONTEXT_GUARD_MARKER);
  } catch {
    return false;
  }
}

/**
 * Append the SimplyCode context management instructions to ~/.claude/CLAUDE.md.
 * Creates the file and directory if they don't exist. Idempotent — skips
 * if the block is already present.
 */
export async function appendContextGuardInstructions(): Promise<boolean> {
  if (await hasContextGuardInstructions()) {
    return false; // already present
  }

  const claudeDir = join(homedir(), '.claude');
  await mkdir(claudeDir, { recursive: true });

  const filePath = getClaudeMdPath();
  let existing = '';
  try {
    existing = await readFile(filePath, 'utf-8');
  } catch {
    // File doesn't exist yet — that's fine
  }

  const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  await writeFile(filePath, existing + separator + CONTEXT_GUARD_BLOCK, 'utf-8');
  return true;
}
