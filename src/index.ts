#!/usr/bin/env node

/**
 * SimplyCode CLI
 *
 * Launches coding agents (Claude Code, Continue) configured to use
 * the SimplyCode gateway for affordable LLM inference.
 *
 * Usage:
 *   simplycode              Launch Claude Code with SimplyCode gateway
 *   simplycode --continue   Launch Continue with SimplyCode gateway
 *   simplycode --status     Show auth status and usage
 *   simplycode --login      Authenticate via device code flow
 */

import { launchClaude, launchContinue } from './launch.js';

const args = process.argv.slice(2);

async function main(): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
simplycode — Launch coding agents with SimplyCode gateway

Usage:
  simplycode              Launch Claude Code with SimplyCode backend
  simplycode --continue   Launch Continue with SimplyCode backend
  simplycode --status     Show auth status and usage
  simplycode --login      Authenticate via device code flow
  simplycode --help       Show this help message
`);
    return;
  }

  if (args.includes('--continue')) {
    await launchContinue();
  } else {
    await launchClaude();
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
