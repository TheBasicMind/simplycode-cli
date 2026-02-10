/**
 * Gateway Client
 *
 * HTTP client for SimplyCode gateway OAuth endpoints.
 * Pure HTTP layer with no UI or storage concerns.
 */

import type { DeviceCodeResponse, TokenResponse, TokenError, ValidateResponse } from './types.js';
import { readConfig } from './config.js';

let cachedGatewayUrl: string | null = null;

export async function getGatewayUrl(): Promise<string> {
  if (cachedGatewayUrl) return cachedGatewayUrl;

  // env var overrides everything
  if (process.env.SIMPLYCODE_GATEWAY_URL) {
    cachedGatewayUrl = process.env.SIMPLYCODE_GATEWAY_URL;
    return cachedGatewayUrl;
  }

  // then check ~/.simplycode/config.json
  const config = await readConfig();
  if (config?.gatewayUrl) {
    cachedGatewayUrl = config.gatewayUrl;
    return cachedGatewayUrl;
  }

  // default for local dev
  cachedGatewayUrl = 'http://localhost:8080';
  return cachedGatewayUrl;
}

export async function requestDeviceCode(clientId: string): Promise<DeviceCodeResponse> {
  const url = `${await getGatewayUrl()}/oauth/device/code`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      scope: 'api.inference',
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  return response.json();
}

export async function pollDeviceToken(
  deviceCode: string,
  clientId: string,
): Promise<TokenResponse | TokenError> {
  const url = `${await getGatewayUrl()}/oauth/device/token`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: clientId,
    }),
  });

  return response.json();
}

export async function refreshToken(refreshToken: string): Promise<TokenResponse | TokenError> {
  const url = `${await getGatewayUrl()}/oauth/device/refresh`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  return response.json();
}

export async function validateToken(token: string): Promise<ValidateResponse> {
  const url = `${await getGatewayUrl()}/oauth/device/validate?token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    method: 'GET',
  });

  return response.json();
}
