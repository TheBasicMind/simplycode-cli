/**
 * Launch Functions
 *
 * Spawns coding CLIs as child processes with SimplyCode gateway
 * environment variables. Env vars are scoped to the child process
 * only — the parent shell is never modified.
 */

import { spawn } from 'node:child_process';
import { writeFile, unlink, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as clack from '@clack/prompts';
import { getValidToken } from './auth.js';
import { getGatewayUrl } from './gateway-client.js';

const CLI_FLAGS = ['--login', '--status', '--reset', '--help', '--continue', '--compact'];

function filterArgs(args: string[]): string[] {
  const raw = args.slice(2);
  const filtered: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (CLI_FLAGS.includes(raw[i])) continue;
    // --gateway takes a value argument, skip both
    if (raw[i] === '--gateway') { i++; continue; }
    filtered.push(raw[i]);
  }
  return filtered;
}

/**
 * Create an API key helper script that delegates to `simplycode --print-token`.
 * Claude Code calls this script to get a fresh token — on startup and on 401
 * retries. The --print-token command handles refresh automatically.
 */
async function createApiKeyHelper(): Promise<string> {
  const helperPath = join(tmpdir(), `simplycode-key-helper-${process.pid}.sh`);
  await writeFile(helperPath, `#!/bin/sh\nsimplycode --print-token\n`);
  await chmod(helperPath, 0o700);
  return helperPath;
}

/**
 * Spawn Claude Code with ANTHROPIC_BASE_URL pointing at the SimplyCode gateway.
 */
export async function launchClaude(): Promise<void> {
  const gatewayUrl = await getGatewayUrl();
  const accessToken = await getValidToken();

  clack.log.step(`Gateway: ${gatewayUrl}`);
  clack.note(
    `Claude Code is now launching and you will be interacting\n` +
    `with it directly.`,
    'Handing over to Claude Code',
  );

  // Create a helper script so Claude Code uses our token
  // instead of its own Keychain credentials (Claude Max/Pro).
  // The script calls `simplycode --print-token` which handles refresh.
  const helperPath = await createApiKeyHelper();

  const settings = JSON.stringify({ apiKeyHelper: helperPath });
  const userArgs = filterArgs(process.argv);

  const child = spawn('claude', ['--settings', settings, ...userArgs], {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: gatewayUrl,
    },
  });

  // Clean up helper script on exit
  const cleanup = () => { unlink(helperPath).catch(() => {}); };

  child.on('error', (err) => {
    cleanup();
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      clack.log.error('Claude Code CLI not found. Install it with:');
      console.error('  npm install -g @anthropic-ai/claude-code');
    } else {
      clack.log.error(`Failed to launch Claude Code: ${err.message}`);
    }
    process.exit(1);
  });

  child.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });
}

/**
 * Spawn Continue CLI configured to use the SimplyCode gateway.
 */
export async function launchContinue(): Promise<void> {
  const gatewayUrl = await getGatewayUrl();
  const accessToken = await getValidToken();

  clack.log.info(`Launching Continue CLI with SimplyCode backend`);
  clack.log.step(`Gateway: ${gatewayUrl}`);

  // TODO: generate/update Continue config.yaml pointing at gateway

  const child = spawn('continue', filterArgs(process.argv), {
    stdio: 'inherit',
    env: {
      ...process.env,
      // TODO: Continue-specific env vars for gateway (if needed)
    },
  });

  child.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      clack.log.error('Continue CLI not found. Install it with:');
      console.error('  npm install -g @continuedev/cli');
    } else {
      clack.log.error(`Failed to launch Continue: ${err.message}`);
    }
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}
