/**
 * Launch Functions
 *
 * Spawns coding CLIs as child processes with SimplyCode gateway
 * environment variables. Env vars are scoped to the child process
 * only — the parent shell is never modified.
 */

import { spawn } from 'node:child_process';

const GATEWAY_URL = process.env.SIMPLYCODE_GATEWAY_URL || 'http://localhost:8080';

/**
 * Spawn Claude Code with ANTHROPIC_BASE_URL pointing at the SimplyCode gateway.
 */
export async function launchClaude(): Promise<void> {
  console.log('Launching Claude Code with SimplyCode gateway...');
  console.log(`Gateway: ${GATEWAY_URL}`);
  console.log('');

  const child = spawn('claude', process.argv.slice(2).filter(a => a !== '--claude'), {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: GATEWAY_URL,
      // TODO: inject access token from stored auth
    },
  });

  child.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error('Claude Code CLI not found. Install it with:');
      console.error('  npm install -g @anthropic-ai/claude-code');
    } else {
      console.error('Failed to launch Claude Code:', err.message);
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
  console.log('Launching Continue with SimplyCode gateway...');
  console.log(`Gateway: ${GATEWAY_URL}`);
  console.log('');

  // TODO: session context transfer from Claude Code
  // TODO: generate/update Continue config pointing at gateway

  const child = spawn('continue', process.argv.slice(2).filter(a => a !== '--continue'), {
    stdio: 'inherit',
    env: {
      ...process.env,
      // TODO: Continue-specific env vars for gateway
    },
  });

  child.on('error', (err) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error('Continue CLI not found. Install it with:');
      console.error('  npm install -g @continuedev/cli');
    } else {
      console.error('Failed to launch Continue:', err.message);
    }
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}
