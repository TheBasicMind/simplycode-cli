/**
 * Shared types for the SimplyCode CLI.
 * These mirror the gateway's OAuth response shapes.
 */

export interface StoredCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix timestamp ms
  userId: string;
  scope: string;
}

export interface Preferences {
  defaultClient: 'claude' | 'continue';
}

export interface CliConfig {
  gatewayUrl: string;
}

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete?: string;
  expires_in: number;
  interval: number;
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export interface TokenError {
  error: string;
  error_description?: string;
}

export interface ValidateResponse {
  valid: boolean;
  user_id?: string;
  scope?: string;
  error?: string;
}
