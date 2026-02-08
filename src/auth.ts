/**
 * Auth Module
 *
 * Handles device code authentication flow and token storage.
 * Tokens are stored locally and refreshed automatically.
 *
 * TODO: Implement device code flow against gateway's OAuth endpoints
 * TODO: Secure token storage (OS keychain or encrypted file)
 * TODO: Automatic token refresh before expiry
 */

export interface StoredCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
}

/**
 * Get stored credentials, refreshing if expired.
 */
export async function getCredentials(): Promise<StoredCredentials | null> {
  // TODO: read from secure storage
  // TODO: refresh if expired
  return null;
}

/**
 * Run the device code login flow.
 */
export async function login(): Promise<StoredCredentials> {
  // TODO: POST /oauth/device/code to gateway
  // TODO: Display user code and verification URL
  // TODO: Poll /oauth/device/token until authorized
  // TODO: Store credentials securely
  throw new Error('Login not yet implemented');
}
