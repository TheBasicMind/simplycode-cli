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
 * Generate or update ~/.continue/config.yaml with a SimplyCode provider model
 * and synced MCP servers from Claude Code config.
 *
 * MCP servers are embedded inline in config.yaml (not in separate mcpServers/ files)
 * to ensure they load when Continue is launched with --config.
 *
 * Claude Code MCP levels mapped to Continue:
 * - User-level (~/.claude/.mcp.json) → inline mcpServers in config.yaml
 * - Project-level (<project>/.mcp.json) → inline mcpServers (overrides user by name)
 * Continue doesn't have separate user/project MCP scoping, so both are merged.
 */
export async function generateContinueConfig(
  gatewayUrl: string,
  accessToken: string,
  projectPath?: string,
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

  // Sync MCP servers from Claude Code into config.yaml inline
  const mcpServers = collectMcpServers(projectPath);
  if (mcpServers.length > 0) {
    // Merge with any existing non-SimplyCode MCP servers in config
    const existingMcp = (config.mcpServers as ContinueMcpEntry[] | undefined) || [];
    const syncedNames = new Set(mcpServers.map((s) => s.name));
    // Keep existing entries not managed by our sync
    const preserved = existingMcp.filter((s) => !syncedNames.has(s.name));
    config.mcpServers = [...preserved, ...mcpServers];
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
 * Collect MCP servers from Claude Code config files.
 * Reads user-level (~/.claude/.mcp.json) and project-level (<project>/.mcp.json).
 * Project-level overrides user-level for same-name servers.
 */
function collectMcpServers(projectPath?: string): ContinueMcpEntry[] {
  const claudeDir = getClaudeHomeDir();
  const servers = new Map<string, ContinueMcpEntry>();

  // Read synchronously-safe: these are small JSON files
  try {
    const globalRaw = require('fs').readFileSync(join(claudeDir, '.mcp.json'), 'utf-8');
    const globalConfig = JSON.parse(globalRaw) as ClaudeMcpConfig;
    if (globalConfig?.mcpServers) {
      for (const [name, server] of Object.entries(globalConfig.mcpServers)) {
        servers.set(name, translateMcpServer(name, server));
      }
    }
  } catch {
    // No user-level MCP config
  }

  if (projectPath) {
    try {
      const projectRaw = require('fs').readFileSync(join(projectPath, '.mcp.json'), 'utf-8');
      const projectConfig = JSON.parse(projectRaw) as ClaudeMcpConfig;
      if (projectConfig?.mcpServers) {
        for (const [name, server] of Object.entries(projectConfig.mcpServers)) {
          servers.set(name, translateMcpServer(name, server));
        }
      }
    } catch {
      // No project-level MCP config
    }
  }

  return Array.from(servers.values());
}

/**
 * Sync MCP server configurations from Claude Code format to Continue YAML format.
 * Writes to ~/.continue/mcpServers/simplycode-synced.yaml for standalone use.
 * Note: generateContinueConfig also embeds servers inline in config.yaml.
 */
export async function syncMcpServers(projectPath?: string): Promise<void> {
  const servers = collectMcpServers(projectPath);

  if (servers.length === 0) {
    return;
  }

  const continueDir = getContinueHomeDir();
  const mcpDir = join(continueDir, 'mcpServers');
  await mkdir(mcpDir, { recursive: true });

  const mcpConfig = {
    name: 'SimplyCode MCP Servers',
    version: '0.0.1',
    schema: 'v1',
    mcpServers: servers,
  };

  const yamlStr = stringifyYaml(mcpConfig, { lineWidth: 120 });
  await writeFile(join(mcpDir, 'simplycode-synced.yaml'), yamlStr, 'utf-8');
}
