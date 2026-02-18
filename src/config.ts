/**
 * Config Module
 *
 * File I/O for credentials and preferences in ~/.simplycode/
 */

import { mkdir, readFile, writeFile, unlink, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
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

