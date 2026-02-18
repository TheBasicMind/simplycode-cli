#!/usr/bin/env node

/**
 * SimplyCode CLI
 *
 * Launches coding agents (Claude Code, Continue) configured to use
 * the SimplyCode gateway for affordable LLM inference.
 */

import * as clack from '@clack/prompts';
import chalk from 'chalk';
import { login, getStatus, reset, getValidToken } from './auth.js';
import { launchClaude } from './launch.js';
import {
  readPreferences, writePreferences, writeConfig, readConfig,
  hasContextGuardInstructions, appendContextGuardInstructions,
} from './config.js';
import { getGatewayUrl } from './gateway-client.js';
import { showContinueLaunchMenu, launchContinueCli } from './continue-launch.js';
import { showClaudeQwenLaunchMenu, launchClaudeQwen } from './claude-qwen-launch.js';
import { recoverSwizzleState } from './swizzle.js';
import type { Preferences } from './types.js';

const args = process.argv.slice(2);

async function showHelp(): Promise<void> {
  console.log(`
${chalk.bold('simplycode')} — Launch coding agents with SimplyCode gateway

${chalk.bold('Usage:')}
  simplycode              Launch your preferred coding CLI
  simplycode --login      Authenticate via device code flow
  simplycode --status     Show auth status and usage
  simplycode --reset      Reset all credentials and preferences
  simplycode --continue   Force launch Continue (bypass preference)
  simplycode --gateway <url>      Set gateway URL (saved to ~/.simplycode/config.json)
  simplycode --import-limit <N>   Max conversations to import/export (default: 5)
  simplycode --print-token        Print a valid access token (used internally by apiKeyHelper)
  simplycode --compact            Show context limit warning (used by agent via Bash)
  simplycode --help       Show this help message

${chalk.bold('Session portability:')}
  When launching, you can import conversations from the other CLI tool.
  On exit, you'll be offered to export new conversations back.
  Session content is truncated to fit Qwen 2.5-Coder's 128K context window.

${chalk.bold('First run:')}
  On first run, you'll be prompted to choose between Claude Code (recommended)
  and Continue. This preference is saved for subsequent runs.
`);
}

async function showStatus(): Promise<void> {
  clack.intro(chalk.bold('SimplyCode Status'));

  const status = await getStatus();

  if (!status.loggedIn) {
    clack.log.warn('Not logged in');
    clack.outro('Run: simplycode --login');
    return;
  }

  clack.log.success(`Logged in as: ${status.userId}`);
  clack.log.step(`Scope: ${status.scope}`);
  clack.log.step(`Token expires in: ${Math.floor((status.expiresIn ?? 0) / 60)} minutes`);
  clack.log.step(`Gateway: ${await getGatewayUrl()}`);

  const prefs = await readPreferences();
  if (prefs) {
    clack.log.step(`Default CLI: ${prefs.defaultClient}`);
  }

  clack.outro('All systems operational');
}

async function handleReset(): Promise<void> {
  clack.intro(chalk.bold('Reset SimplyCode'));

  const confirmed = await clack.confirm({
    message: 'This will delete all credentials and preferences. Continue?',
  });

  if (clack.isCancel(confirmed) || !confirmed) {
    clack.cancel('Reset cancelled');
    process.exit(0);
  }

  await reset();
  clack.log.success('All credentials and preferences deleted');
  clack.outro('Run simplycode --login to re-authenticate');
}

function isGatewayError(error: unknown): boolean {
  if (error instanceof TypeError && error.message === 'fetch failed') return true;
  const cause = (error as { cause?: { code?: string } })?.cause;
  if (cause?.code && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND'].includes(cause.code)) {
    return true;
  }
  return false;
}

async function ensureAuthenticated(): Promise<void> {
  try {
    await getValidToken();
  } catch (error) {
    if (isGatewayError(error)) {
      const url = await getGatewayUrl();
      throw new Error(`Cannot reach gateway at ${url}. Is the gateway server running?`);
    }
    // Not logged in, run login flow
    clack.log.warn('Not logged in — starting login...');
    await login();
    clack.log.success('Login successful!');
  }
}

async function offerContextGuardSetup(): Promise<void> {
  if (await hasContextGuardInstructions()) return;

  const shouldAdd = await clack.confirm({
    message: 'Add context management instructions to ~/.claude/CLAUDE.md?\n' +
      '  This helps the AI manage Qwen\'s 128K context window. Recommended.',
  });

  if (clack.isCancel(shouldAdd) || !shouldAdd) {
    clack.log.info('Skipped. You can add them later with simplycode --setup-context.');
    return;
  }

  const added = await appendContextGuardInstructions();
  if (added) {
    clack.log.success('Context management instructions added to ~/.claude/CLAUDE.md');
  } else {
    clack.log.info('Instructions already present in ~/.claude/CLAUDE.md');
  }
}

async function getOrPromptClientPreference(forceClient?: 'claude' | 'continue'): Promise<'claude' | 'continue'> {
  if (forceClient) {
    return forceClient;
  }

  const prefs = await readPreferences();
  if (prefs) {
    return prefs.defaultClient;
  }

  // First-run: prompt user for CLI preference
  const choice = await clack.select({
    message: 'Which coding CLI would you like to use?',
    options: [
      { value: 'claude', label: 'Claude Code', hint: 'Recommended' },
      { value: 'continue', label: 'Continue CLI' },
    ],
  });

  if (clack.isCancel(choice)) {
    clack.cancel('Setup cancelled');
    process.exit(0);
  }

  const selectedClient = choice as 'claude' | 'continue';

  // Save preference
  await writePreferences({ defaultClient: selectedClient });
  clack.log.success(`Preference saved: ${selectedClient}`);

  return selectedClient;
}

async function main(): Promise<void> {
  // Handle --help
  if (args.includes('--help') || args.includes('-h')) {
    await showHelp();
    return;
  }

  // Handle --print-token (used by apiKeyHelper — must output only the token)
  if (args.includes('--print-token')) {
    const token = await getValidToken();
    process.stdout.write(token);
    return;
  }

  // Handle --compact (called by agent when context guard fires SC_CONTEXT_CRITICAL)
  if (args.includes('--compact')) {
    console.log(chalk.bgRed.white.bold('\n CONTEXT LIMIT CRITICAL \n'));
    console.log(chalk.red('The SimplyCode gateway reports your conversation context'));
    console.log(chalk.red('is approaching Qwen 2.5-Coder\'s 128K token limit.\n'));
    console.log(chalk.yellow.bold('  You MUST type /compact in Claude Code NOW.\n'));
    console.log(chalk.dim('If you don\'t compact, the next request will fail with a'));
    console.log(chalk.dim('context length error from the inference server.\n'));
    return;
  }

  clack.intro(chalk.bold(chalk.cyan('SimplyCode')));

  try {
    // Handle --gateway <url>
    const gatewayIdx = args.indexOf('--gateway');
    if (gatewayIdx !== -1) {
      const url = args[gatewayIdx + 1];
      if (!url || url.startsWith('--')) {
        clack.log.error('Usage: simplycode --gateway <url>');
        clack.outro(chalk.red('Failed'));
        process.exit(1);
      }
      await writeConfig({ gatewayUrl: url });
      clack.log.success(`Gateway URL saved: ${url}`);
      clack.outro('Done');
      return;
    }

    // Handle --login
    if (args.includes('--login')) {
      await login();
      clack.outro(chalk.green('Login successful!'));
      return;
    }

    // Handle --status
    if (args.includes('--status')) {
      await showStatus();
      return;
    }

    // Handle --reset
    if (args.includes('--reset')) {
      await handleReset();
      return;
    }

    // Recover from any previous swizzle crash before proceeding
    await recoverSwizzleState();

    // Parse --import-limit
    const importLimitIdx = args.indexOf('--import-limit');
    const importLimit = importLimitIdx !== -1 ? parseInt(args[importLimitIdx + 1], 10) || 5 : 5;

    // Default: ensure auth, get/prompt CLI preference, and launch
    await ensureAuthenticated();
    await offerContextGuardSetup();

    const forceClient = args.includes('--continue') ? 'continue' : undefined;
    const client = await getOrPromptClientPreference(forceClient);

    if (client === 'continue') {
      // Continue CLI flow with session import menu
      const menuResult = await showContinueLaunchMenu(process.cwd(), importLimit);
      await launchContinueCli({
        briefPath: menuResult.briefPath,
        importLimit,
      });
    } else {
      // Claude Code backed by Qwen 2.5-Coder with folder swizzle
      const menuResult = await showClaudeQwenLaunchMenu(process.cwd(), importLimit);
      await launchClaudeQwen(process.cwd(), {
        ...menuResult,
        importLimit,
      });
    }
  } catch (error) {
    clack.log.error(error instanceof Error ? error.message : String(error));
    clack.outro(chalk.red('Failed'));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
