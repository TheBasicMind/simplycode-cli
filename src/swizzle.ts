/**
 * Folder Swizzle Manager
 *
 * Manages symlink-based folder swizzling for Claude-on-Qwen sessions.
 * Separates Anthropic-length conversations from Qwen-safe truncated copies
 * so Claude Code sees only sessions within Qwen 2.5-Coder's 128K context limit.
 *
 * Directory layout:
 *   ~/.claude/projects/{path}.anthropic/  ← real dir, full-length conversations
 *   ~/.claude/projects/{path}.qwen/       ← real dir, truncated copies
 *   ~/.claude/projects/{path}             ← symlink → .anthropic or .qwen
 */

import {
  mkdir, readdir, rename, rm, lstat, symlink, readlink, unlink,
  copyFile, writeFile, readFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { ensureConfigDir, getConfigDir } from './config.js';
import { truncateJsonlFile } from './session-brief.js';

const execAsync = promisify(exec);

// --- Types ---

export interface SwizzleState {
  mode: 'anthropic' | 'qwen';
  projectPath: string;
  timestamp: string;
}

// --- Directory helpers ---

function getClaudeHomeDir(): string {
  return process.env.CLAUDE_HOME_DIR || join(homedir(), '.claude');
}

/**
 * Encode a project path the way Claude Code does for its projects directory.
 * /Users/foo/bar → -Users-foo-bar
 */
export function getProjectDirPath(projectPath: string): string {
  const cleaned = projectPath.replace(/\/+$/, ''); // strip trailing slash
  return cleaned.replace(/\//g, '-');
}

function getProjectDir(projectPath: string): string {
  const claudeDir = getClaudeHomeDir();
  const encoded = getProjectDirPath(projectPath);
  return join(claudeDir, 'projects', encoded);
}

// --- State management ---

const SWIZZLE_STATE_FILE = 'swizzle-state.json';

export async function readSwizzleState(): Promise<SwizzleState | null> {
  try {
    const filePath = join(getConfigDir(), SWIZZLE_STATE_FILE);
    const content = await readFile(filePath, 'utf-8');
    return JSON.parse(content) as SwizzleState;
  } catch {
    return null;
  }
}

export async function writeSwizzleState(state: SwizzleState): Promise<void> {
  await ensureConfigDir();
  const filePath = join(getConfigDir(), SWIZZLE_STATE_FILE);
  await writeFile(filePath, JSON.stringify(state, null, 2), 'utf-8');
}

// --- Concurrent session detection ---

/**
 * Check if a Claude Code process is currently running (excluding our own process tree).
 */
export async function isClaudeRunning(): Promise<boolean> {
  try {
    const { stdout } = await execAsync('pgrep -f "claude" 2>/dev/null || true');
    const pids = stdout.trim().split('\n').filter(Boolean);
    // Exclude our own process and parent
    const ownPid = process.pid.toString();
    const parentPid = process.ppid?.toString();
    const externalPids = pids.filter((pid) => pid !== ownPid && pid !== parentPid);
    return externalPids.length > 0;
  } catch {
    return false;
  }
}

// --- Filesystem helpers ---

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function isSymlink(path: string): Promise<boolean> {
  try {
    const s = await lstat(path);
    return s.isSymbolicLink();
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    const s = await lstat(path);
    return s.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Atomically replace a symlink target.
 * Creates a temporary symlink and renames it over the existing one.
 */
async function replaceSymlink(linkPath: string, target: string): Promise<void> {
  const tmpLink = linkPath + '.tmp-' + process.pid;
  try {
    await symlink(target, tmpLink);
    await rename(tmpLink, linkPath);
  } catch (err) {
    // Clean up temp if rename failed
    await unlink(tmpLink).catch(() => {});
    throw err;
  }
}

// --- Swizzle operations ---

/**
 * Activate Qwen swizzle: move real dir to .anthropic, build .qwen with truncated copies,
 * symlink project dir → .qwen.
 */
export async function activateQwenSwizzle(
  projectPath: string,
  sessionIds: string[],
  maxChars: number,
): Promise<void> {
  const projDir = getProjectDir(projectPath);
  const anthropicDir = `${projDir}.anthropic`;
  const qwenDir = `${projDir}.qwen`;

  // If already swizzled (symlink exists), deactivate first to get clean state
  if (await isSymlink(projDir)) {
    const target = await readlink(projDir);
    if (target.includes('.qwen')) {
      // Already in qwen mode — clean up and rebuild
      await rm(qwenDir, { recursive: true, force: true });
    } else {
      // In anthropic mode — just remove symlink, rename is already done
    }
    await unlink(projDir);
  } else if (await isDirectory(projDir)) {
    // Real directory — rename to .anthropic
    if (await exists(anthropicDir)) {
      // .anthropic already exists (shouldn't happen normally — recovery scenario)
      // Keep existing .anthropic as source of truth
    } else {
      await rename(projDir, anthropicDir);
    }
  }

  // Build .qwen directory with truncated copies
  await mkdir(qwenDir, { recursive: true });

  // Get all items in .anthropic
  const anthropicItems = await readdir(anthropicDir);

  for (const item of anthropicItems) {
    const srcPath = join(anthropicDir, item);
    const dstPath = join(qwenDir, item);
    const srcStat = await lstat(srcPath);

    if (item.endsWith('.jsonl') && sessionIds.includes(item.replace('.jsonl', ''))) {
      // Truncate selected sessions
      await truncateJsonlFile(srcPath, dstPath, maxChars);
    } else if (item.endsWith('.jsonl')) {
      // Non-selected JSONL — still truncate but include
      await truncateJsonlFile(srcPath, dstPath, maxChars);
    } else if (srcStat.isDirectory()) {
      // Symlink subdirectories (file-history snapshots)
      await symlink(srcPath, dstPath).catch(() => {});
    }
    // Skip other file types
  }

  // Create symlink → .qwen
  await symlink(qwenDir, projDir);

  // Write state
  await writeSwizzleState({
    mode: 'qwen',
    projectPath,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Deactivate Qwen swizzle: merge new sessions from .qwen to .anthropic,
 * switch symlink to .anthropic.
 */
export async function deactivateQwenSwizzle(projectPath: string): Promise<void> {
  const projDir = getProjectDir(projectPath);
  const anthropicDir = `${projDir}.anthropic`;
  const qwenDir = `${projDir}.qwen`;

  if (!await exists(anthropicDir)) {
    // Nothing to restore — shouldn't happen
    return;
  }

  // Find new sessions in .qwen that don't exist in .anthropic
  if (await exists(qwenDir)) {
    const qwenFiles = await readdir(qwenDir);
    const anthropicFiles = new Set(await readdir(anthropicDir));

    for (const file of qwenFiles) {
      if (file.endsWith('.jsonl') && !anthropicFiles.has(file)) {
        // Genuinely new session — copy to anthropic
        const srcPath = join(qwenDir, file);
        const srcStat = await lstat(srcPath);
        if (!srcStat.isSymbolicLink()) {
          await copyFile(srcPath, join(anthropicDir, file));
        }
      }
    }

    // Remove .qwen directory
    await rm(qwenDir, { recursive: true, force: true });
  }

  // Switch symlink to .anthropic
  if (await isSymlink(projDir)) {
    await unlink(projDir);
  }
  await symlink(anthropicDir, projDir);

  // Update state
  await writeSwizzleState({
    mode: 'anthropic',
    projectPath,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Recover from a crashed swizzle by restoring to anthropic mode.
 */
export async function recoverSwizzleState(): Promise<void> {
  const state = await readSwizzleState();
  if (!state) return;

  if (state.mode === 'anthropic') return; // Already in correct state

  // State says qwen — try to restore to anthropic
  const projDir = getProjectDir(state.projectPath);
  const anthropicDir = `${projDir}.anthropic`;

  if (!await exists(anthropicDir)) {
    // Can't recover — .anthropic dir is missing
    // Clear state to avoid infinite recovery loops
    await writeSwizzleState({
      mode: 'anthropic',
      projectPath: state.projectPath,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  // Deactivate cleanly
  await deactivateQwenSwizzle(state.projectPath);
}
