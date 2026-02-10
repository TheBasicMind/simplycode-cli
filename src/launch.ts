/**
 * Launch Functions
 *
 * Spawns coding CLIs as child processes with SimplyCode gateway
 * environment variables. Env vars are scoped to the child process
 * only — the parent shell is never modified.
 */

import { spawn } from 'node:child_process';
import * as clack from '@clack/prompts';
import { getValidToken } from './auth.js';
import { getGatewayUrl } from './gateway-client.js';

const CLI_FLAGS = ['--login', '--status', '--reset', '--help', '--continue'];

function filterArgs(args: string[]): string[] {
  return args.slice(2).filter((arg) => !CLI_FLAGS.includes(arg));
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
    `with it directly. If Claude Code asks about a "custom API\n` +
    `key", select Yes to route through SimplyCode.`,
    'Handing over to Claude Code',
  );

  const child = spawn('claude', filterArgs(process.argv), {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: gatewayUrl,
      ANTHROPIC_API_KEY: accessToken,
    },
  });

  child.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      clack.log.error('Claude Code CLI not found. Install it with:');
      console.error('  npm install -g @anthropic-ai/claude-code');
    } else {
      clack.log.error(`Failed to launch Claude Code: ${err.message}`);
    }
    process.exit(1);
  });

  child.on('exit', (code) => {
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
