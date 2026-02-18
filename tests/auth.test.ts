import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { StoredCredentials, DeviceCodeResponse, TokenResponse } from '../src/types.js';

// Mock the dependencies
vi.mock('../src/config.js');
vi.mock('../src/gateway-client.js');
vi.mock('node:child_process', () => ({
  exec: vi.fn(),
}));

import { readCredentials, writeCredentials, deleteCredentials, deletePreferences } from '../src/config.js';
import { requestDeviceCode, pollDeviceToken, refreshToken, validateToken } from '../src/gateway-client.js';
import { login, getValidToken, getStatus, reset } from '../src/auth.js';

describe('auth module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getValidToken', () => {
    it('should return stored access token when not expired', async () => {
      const mockCreds: StoredCredentials = {
        accessToken: 'valid-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 3600000, // expires in 1 hour
        userId: 'user-123',
        scope: 'api.inference',
      };

      vi.mocked(readCredentials).mockResolvedValue(mockCreds);

      const token = await getValidToken();
      expect(token).toBe('valid-token');
      expect(refreshToken).not.toHaveBeenCalled();
    });

    it('should refresh token when expired', async () => {
      const mockCreds: StoredCredentials = {
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() - 1000, // expired 1 second ago
        userId: 'user-123',
        scope: 'api.inference',
      };

      const mockNewTokens: TokenResponse = {
        access_token: 'new-access-token',
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: 'new-refresh-token',
        scope: 'api.inference',
      };

      vi.mocked(readCredentials).mockResolvedValue(mockCreds);
      vi.mocked(refreshToken).mockResolvedValue(mockNewTokens);

      const token = await getValidToken();

      expect(token).toBe('new-access-token');
      expect(refreshToken).toHaveBeenCalledWith('refresh-token');
      expect(writeCredentials).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: 'new-access-token',
          refreshToken: 'new-refresh-token',
        }),
      );
    });

    it('should throw when no credentials exist', async () => {
      vi.mocked(readCredentials).mockResolvedValue(null);

      await expect(getValidToken()).rejects.toThrow('Not logged in');
    });

    it('should delete credentials and throw when refresh fails', async () => {
      const mockCreds: StoredCredentials = {
        accessToken: 'expired-token',
        refreshToken: 'invalid-refresh-token',
        expiresAt: Date.now() - 1000,
        userId: 'user-123',
        scope: 'api.inference',
      };

      vi.mocked(readCredentials).mockResolvedValue(mockCreds);
      vi.mocked(refreshToken).mockResolvedValue({
        error: 'invalid_grant',
        error_description: 'Refresh token expired',
      });

      await expect(getValidToken()).rejects.toThrow('Refresh token expired');
      expect(deleteCredentials).toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('should return loggedIn false when no credentials', async () => {
      vi.mocked(readCredentials).mockResolvedValue(null);

      const status = await getStatus();
      expect(status).toEqual({ loggedIn: false });
    });

    it('should return validation result when credentials exist', async () => {
      const mockCreds: StoredCredentials = {
        accessToken: 'test-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 3600000,
        userId: 'user-123',
        scope: 'api.inference',
      };

      vi.mocked(readCredentials).mockResolvedValue(mockCreds);
      vi.mocked(validateToken).mockResolvedValue({
        valid: true,
        user_id: 'user-123',
        scope: 'api.inference',
      });

      const status = await getStatus();

      expect(status).toEqual({
        loggedIn: true,
        userId: 'user-123',
        scope: 'api.inference',
        expiresIn: expect.any(Number),
      });
      expect(validateToken).toHaveBeenCalledWith('test-token');
    });
  });

  describe('reset', () => {
    it('should delete credentials and preferences', async () => {
      vi.mocked(deleteCredentials).mockResolvedValue(undefined);
      vi.mocked(deletePreferences).mockResolvedValue(undefined);

      await reset();

      expect(deleteCredentials).toHaveBeenCalled();
      expect(deletePreferences).toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('should complete device flow and store credentials', async () => {
      const mockDeviceCode: DeviceCodeResponse = {
        device_code: 'device-123',
        user_code: 'ABCD-1234',
        verification_uri: 'http://localhost:3000/activate',
        expires_in: 600,
        interval: 1, // 1 second for test
      };

      const mockTokens: TokenResponse = {
        access_token: 'new-access-token',
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: 'new-refresh-token',
        scope: 'api.inference',
      };

      vi.mocked(requestDeviceCode).mockResolvedValue(mockDeviceCode);
      vi.mocked(pollDeviceToken)
        .mockResolvedValueOnce({ error: 'authorization_pending' })
        .mockResolvedValueOnce(mockTokens);

      const creds = await login();

      expect(requestDeviceCode).toHaveBeenCalledWith('simplycode-cli');
      expect(pollDeviceToken).toHaveBeenCalledWith('device-123', 'simplycode-cli');
      expect(writeCredentials).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: 'new-access-token',
          refreshToken: 'new-refresh-token',
        }),
      );
      expect(creds.accessToken).toBe('new-access-token');
    }, 10000); // 10s timeout for polling test

    it('should throw on expired device code', async () => {
      const mockDeviceCode: DeviceCodeResponse = {
        device_code: 'device-123',
        user_code: 'ABCD-1234',
        verification_uri: 'http://localhost:3000/activate',
        expires_in: 600,
        interval: 1,
      };

      vi.mocked(requestDeviceCode).mockResolvedValue(mockDeviceCode);
      vi.mocked(pollDeviceToken).mockResolvedValue({
        error: 'expired_token',
        error_description: 'Device code has expired',
      });

      await expect(login()).rejects.toThrow('Device code has expired');
    }, 10000);
  });
});
