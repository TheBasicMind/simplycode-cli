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
import {
  readPreferences, writePreferences, writeConfig,
} from './config.js';
import { getGatewayUrl } from './gateway-client.js';
import { showContinueLaunchMenu, launchContinueCli } from './continue-launch.js';
import { showClaudeQwenLaunchMenu, launchClaudeQwen } from './claude-qwen-launch.js';
import type { Preferences } from './types.js';

const args = process.argv.slice(2);

async function showHelp(): Promise<void> {
  console.log(`
${chalk.bold('simplycode')} (${chalk.dim('scode')}) — Launch coding agents with SimplyCode gateway

${chalk.bold('Usage:')}
  simplycode                      Launch your preferred coding CLI
  scode                           Short alias (all flags work the same)
  simplycode --resume             Resume last conversation (or show picker)
  simplycode --resume <id>        Resume a specific conversation by ID
  simplycode --login              Authenticate via device code flow
  simplycode --status             Show auth status and usage
  simplycode --reset              Reset all credentials and preferences
  simplycode --continue           Force launch Continue (bypass preference)
  simplycode --gateway <url>      Set gateway URL (saved to ~/.simplycode/config.json)
  simplycode --import-limit <N>   Max conversations to import/export (default: 5)
  simplycode --print-token        Print a valid access token (used internally by apiKeyHelper)
  simplycode --help               Show this help message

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

    // Parse --import-limit
    const importLimitIdx = args.indexOf('--import-limit');
    const importLimit = importLimitIdx !== -1 ? parseInt(args[importLimitIdx + 1], 10) || 5 : 5;

    // Parse --resume [optional-id]
    const resumeIdx = args.indexOf('--resume');
    const hasResume = resumeIdx !== -1;
    let resumeId: string | undefined;
    if (hasResume) {
      const nextArg = args[resumeIdx + 1];
      if (nextArg && !nextArg.startsWith('--')) {
        resumeId = nextArg;
      }
    }

    // Default: ensure auth, get/prompt CLI preference, and launch
    await ensureAuthenticated();

    const forceClient = args.includes('--continue') ? 'continue' : undefined;
    const client = await getOrPromptClientPreference(forceClient);

    if (client === 'continue') {
      if (hasResume) {
        // --resume with ID → cn --fork <id>; --resume without ID → cn --resume
        await launchContinueCli({ resume: true, resumeId, importLimit });
      } else {
        // Normal flow: session import menu
        const menuResult = await showContinueLaunchMenu(process.cwd(), importLimit);
        await launchContinueCli({
          briefPath: menuResult.briefPath,
          importLimit,
        });
      }
    } else {
      if (hasResume) {
        // --resume → pass through directly to claude (skip session menu)
        await launchClaudeQwen(process.cwd(), {
          action: resumeId ? 'choose' : 'continue-last',
          resume: true,
          resumeSessionId: resumeId,
          importLimit,
        });
      } else {
        // Normal flow: session selection menu
        const menuResult = await showClaudeQwenLaunchMenu(process.cwd(), importLimit);
        await launchClaudeQwen(process.cwd(), {
          ...menuResult,
          importLimit,
        });
      }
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
