/**
 * Auth Module
 *
 * Handles device code authentication flow and token storage.
 * Coordinates config reads/writes with gateway API calls.
 */

import * as clack from '@clack/prompts';
import { exec } from 'node:child_process';
import type { StoredCredentials, TokenResponse, TokenError } from './types.js';
import { readCredentials, writeCredentials, deleteCredentials, deletePreferences } from './config.js';
import { requestDeviceCode, pollDeviceToken, refreshToken, validateToken } from './gateway-client.js';

const TOKEN_EXPIRY_BUFFER = 60_000; // 60 seconds

function isTokenError(response: TokenResponse | TokenError): response is TokenError {
  return 'error' in response;
}

function openBrowser(url: string): void {
  const platform = process.platform;
  const command =
    platform === 'darwin' ? `open "${url}"` : platform === 'win32' ? `start "${url}"` : `xdg-open "${url}"`;

  exec(command, (err) => {
    // Best-effort, ignore errors
  });
}

export async function login(): Promise<StoredCredentials> {
  // 1. Request device code
  const deviceResponse = await requestDeviceCode('simplycode-cli');

  // 2. Display user code prominently
  clack.note(
    `Visit: ${deviceResponse.verification_uri}\nEnter code: ${deviceResponse.user_code}`,
    'Login to SimplyCode',
  );

  // 3. Open browser (best-effort)
  if (deviceResponse.verification_uri_complete) {
    openBrowser(deviceResponse.verification_uri_complete);
  } else {
    openBrowser(deviceResponse.verification_uri);
  }

  // 4. Poll for authorization
  const spinner = clack.spinner();
  spinner.start('Waiting for authorization...');

  const startTime = Date.now();
  const expiresAt = startTime + deviceResponse.expires_in * 1000;

  while (Date.now() < expiresAt) {
    await new Promise((resolve) => setTimeout(resolve, deviceResponse.interval * 1000));

    const tokenResponse = await pollDeviceToken(deviceResponse.device_code, 'simplycode-cli');

    if (isTokenError(tokenResponse)) {
      if (tokenResponse.error === 'authorization_pending' || tokenResponse.error === 'slow_down') {
        // Continue polling
        continue;
      } else {
        // expired_token, access_denied, etc.
        spinner.stop('Authorization failed');
        throw new Error(tokenResponse.error_description || tokenResponse.error);
      }
    }

    // Success!
    spinner.stop('Authorized!');

    const credentials: StoredCredentials = {
      accessToken: tokenResponse.access_token,
      refreshToken: tokenResponse.refresh_token,
      expiresAt: Date.now() + tokenResponse.expires_in * 1000,
      userId: '', // Will be populated on first use
      scope: tokenResponse.scope,
    };

    await writeCredentials(credentials);
    return credentials;
  }

  spinner.stop('Device code expired');
  throw new Error('Device code expired. Please try again.');
}

export async function getValidToken(): Promise<string> {
  const creds = await readCredentials();

  if (!creds) {
    throw new Error('Not logged in. Run: simplycode --login');
  }

  // Check if token is still valid (with buffer)
  if (creds.expiresAt > Date.now() + TOKEN_EXPIRY_BUFFER) {
    return creds.accessToken;
  }

  // Token expired, refresh it
  const refreshResponse = await refreshToken(creds.refreshToken);

  if (isTokenError(refreshResponse)) {
    // Refresh failed, delete credentials
    await deleteCredentials();
    throw new Error(refreshResponse.error_description || refreshResponse.error);
  }

  // Update stored credentials
  const newCreds: StoredCredentials = {
    accessToken: refreshResponse.access_token,
    refreshToken: refreshResponse.refresh_token,
    expiresAt: Date.now() + refreshResponse.expires_in * 1000,
    userId: creds.userId,
    scope: refreshResponse.scope,
  };

  await writeCredentials(newCreds);
  return newCreds.accessToken;
}

export async function getStatus(): Promise<{
  loggedIn: boolean;
  userId?: string;
  scope?: string;
  expiresIn?: number;
}> {
  const creds = await readCredentials();

  if (!creds) {
    return { loggedIn: false };
  }

  const validation = await validateToken(creds.accessToken);

  if (!validation.valid) {
    return { loggedIn: false };
  }

  return {
    loggedIn: true,
    userId: validation.user_id,
    scope: validation.scope,
    expiresIn: Math.floor((creds.expiresAt - Date.now()) / 1000),
  };
}

export async function reset(): Promise<void> {
  await deleteCredentials();
  await deletePreferences();
}
