/**
 * Continue Config Module
 *
 * Generates and manages Continue CLI (cn) configuration pointing at the
 * SimplyCode gateway. Also syncs MCP server configs from Claude Code format
 * to Continue YAML format.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import yaml from 'yaml';
const { parse: parseYaml, stringify: stringifyYaml } = yaml;

export const SIMPLYCODE_MODEL_TITLE = 'SimplyCode (Qwen 2.5-Coder)';

// --- Directory helpers ---

function getContinueHomeDir(): string {
  return process.env.CONTINUE_HOME_DIR || join(homedir(), '.continue');
}

function getClaudeHomeDir(): string {
  return process.env.CLAUDE_HOME_DIR || join(homedir(), '.claude');
}

// --- Config generation ---

interface ContinueModel {
  name: string;
  provider: string;
  model: string;
  apiBase?: string;
  apiKey?: string;
  roles?: string[];
}

interface ContinueConfig {
  name: string;
  version: string;
  schema: string;
  models?: ContinueModel[];
  [key: string]: unknown;
}

function buildSimplyCodeModel(gatewayUrl: string, accessToken: string): ContinueModel {
  // Use Anthropic provider — our gateway serves /v1/messages (Anthropic format)
  // Anthropic SDK appends /messages to apiBase, so we need /v1
  const apiBase = gatewayUrl.replace(/\/+$/, '') + '/v1';

  return {
    name: SIMPLYCODE_MODEL_TITLE,
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    apiBase,
    apiKey: accessToken,
    roles: ['chat', 'edit'],
  };
}

async function readExistingConfig(): Promise<ContinueConfig | null> {
  try {
    const configPath = join(getContinueHomeDir(), 'config.yaml');
    const content = await readFile(configPath, 'utf-8');
    return parseYaml(content) as ContinueConfig;
  } catch {
    return null;
  }
}

/**
 * Generate or update ~/.continue/config.yaml with a SimplyCode provider model.
 * Merges with existing config — preserves user's other models.
 */
export async function generateContinueConfig(
  gatewayUrl: string,
  accessToken: string,
): Promise<void> {
  const continueDir = getContinueHomeDir();
  await mkdir(continueDir, { recursive: true });

  const existing = await readExistingConfig();
  const scModel = buildSimplyCodeModel(gatewayUrl, accessToken);

  let config: ContinueConfig;

  if (existing) {
    config = { ...existing };
    const models = config.models || [];

    // Replace existing SimplyCode model or append
    const scIndex = models.findIndex((m) => m.name === SIMPLYCODE_MODEL_TITLE);
    if (scIndex >= 0) {
      models[scIndex] = scModel;
    } else {
      models.push(scModel);
    }
    config.models = models;
  } else {
    config = {
      name: 'SimplyCode',
      version: '0.0.1',
      schema: 'v1',
      models: [scModel],
    };
  }

  const yaml = stringifyYaml(config, { lineWidth: 120 });
  await writeFile(join(continueDir, 'config.yaml'), yaml, 'utf-8');
}

// --- MCP server sync ---

interface ClaudeMcpServer {
  type?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

interface ClaudeMcpConfig {
  mcpServers: Record<string, ClaudeMcpServer>;
}

interface ContinueMcpEntry {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

async function readClaudeMcpConfig(path: string): Promise<ClaudeMcpConfig | null> {
  try {
    const content = await readFile(path, 'utf-8');
    return JSON.parse(content) as ClaudeMcpConfig;
  } catch {
    return null;
  }
}

function translateMcpServer(name: string, server: ClaudeMcpServer): ContinueMcpEntry {
  if (server.type === 'http' || server.url) {
    return { name, url: server.url };
  }
  // stdio transport
  const entry: ContinueMcpEntry = { name };
  if (server.command) entry.command = server.command;
  if (server.args) entry.args = server.args;
  if (server.env && Object.keys(server.env).length > 0) entry.env = server.env;
  return entry;
}

/**
 * Sync MCP server configurations from Claude Code format to Continue YAML format.
 * Reads ~/.claude/.mcp.json (global) and optionally <project>/.mcp.json (project-level).
 * Writes to ~/.continue/mcpServers/simplycode-synced.yaml.
 */
export async function syncMcpServers(projectPath?: string): Promise<void> {
  const claudeDir = getClaudeHomeDir();

  // Collect servers from global and project-level configs
  const servers = new Map<string, ContinueMcpEntry>();

  const globalConfig = await readClaudeMcpConfig(join(claudeDir, '.mcp.json'));
  if (globalConfig?.mcpServers) {
    for (const [name, server] of Object.entries(globalConfig.mcpServers)) {
      servers.set(name, translateMcpServer(name, server));
    }
  }

  if (projectPath) {
    const projectConfig = await readClaudeMcpConfig(join(projectPath, '.mcp.json'));
    if (projectConfig?.mcpServers) {
      for (const [name, server] of Object.entries(projectConfig.mcpServers)) {
        // Project-level overrides global for same name
        servers.set(name, translateMcpServer(name, server));
      }
    }
  }

  if (servers.size === 0) {
    return; // Nothing to sync
  }

  // Write Continue-format YAML
  const continueDir = getContinueHomeDir();
  const mcpDir = join(continueDir, 'mcpServers');
  await mkdir(mcpDir, { recursive: true });

  const mcpConfig = {
    name: 'SimplyCode MCP Servers',
    version: '0.0.1',
    schema: 'v1',
    mcpServers: Array.from(servers.values()),
  };

  const yaml = stringifyYaml(mcpConfig, { lineWidth: 120 });
  await writeFile(join(mcpDir, 'simplycode-synced.yaml'), yaml, 'utf-8');
}
