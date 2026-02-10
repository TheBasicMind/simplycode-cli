import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { DeviceCodeResponse, TokenResponse, TokenError, ValidateResponse } from '../src/types.js';
import {
  getGatewayUrl,
  requestDeviceCode,
  pollDeviceToken,
  refreshToken,
  validateToken,
} from '../src/gateway-client.js';

describe('gateway-client module', () => {
  const originalEnv = process.env.SIMPLYCODE_GATEWAY_URL;
  const mockFetch = vi.fn();

  beforeEach(() => {
    global.fetch = mockFetch;
    mockFetch.mockReset();
    // Set to default for tests that don't explicitly test env var
    process.env.SIMPLYCODE_GATEWAY_URL = 'http://localhost:8080';
  });

  describe('getGatewayUrl', () => {
    it('should return SIMPLYCODE_GATEWAY_URL env var when set', () => {
      process.env.SIMPLYCODE_GATEWAY_URL = 'https://api.example.com';
      expect(getGatewayUrl()).toBe('https://api.example.com');
    });

    it('should return http://localhost:8080 when env var not set', () => {
      delete process.env.SIMPLYCODE_GATEWAY_URL;
      expect(getGatewayUrl()).toBe('http://localhost:8080');
    });
  });

  describe('requestDeviceCode', () => {
    it('should send correct POST request and return device code response', async () => {
      const mockResponse: DeviceCodeResponse = {
        device_code: 'device-123',
        user_code: 'ABCD-1234',
        verification_uri: 'http://localhost:3000/activate',
        expires_in: 600,
        interval: 5,
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await requestDeviceCode('test-client-id');

      expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/oauth/device/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: 'test-client-id',
          scope: 'api.inference',
        }),
      });
      expect(result).toEqual(mockResponse);
    });

    it('should throw on non-2xx response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
      });

      await expect(requestDeviceCode('test-client-id')).rejects.toThrow('HTTP 400: Bad Request');
    });
  });

  describe('pollDeviceToken', () => {
    it('should return TokenResponse on success', async () => {
      const mockResponse: TokenResponse = {
        access_token: 'access-123',
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: 'refresh-123',
        scope: 'api.inference',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await pollDeviceToken('device-123', 'client-id');

      expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/oauth/device/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: 'device-123',
          client_id: 'client-id',
        }),
      });
      expect(result).toEqual(mockResponse);
    });

    it('should return TokenError on authorization_pending', async () => {
      const mockError: TokenError = {
        error: 'authorization_pending',
        error_description: 'User has not authorized yet',
      };

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => mockError,
      });

      const result = await pollDeviceToken('device-123', 'client-id');
      expect(result).toEqual(mockError);
    });

    it('should return TokenError on expired_token', async () => {
      const mockError: TokenError = {
        error: 'expired_token',
      };

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => mockError,
      });

      const result = await pollDeviceToken('device-123', 'client-id');
      expect(result).toEqual(mockError);
    });
  });

  describe('refreshToken', () => {
    it('should send correct POST request and return new tokens', async () => {
      const mockResponse: TokenResponse = {
        access_token: 'new-access-123',
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: 'new-refresh-123',
        scope: 'api.inference',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await refreshToken('old-refresh-token');

      expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/oauth/device/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: 'old-refresh-token',
        }),
      });
      expect(result).toEqual(mockResponse);
    });

    it('should return TokenError on invalid refresh token', async () => {
      const mockError: TokenError = {
        error: 'invalid_grant',
        error_description: 'Refresh token is invalid or expired',
      };

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => mockError,
      });

      const result = await refreshToken('invalid-token');
      expect(result).toEqual(mockError);
    });
  });

  describe('validateToken', () => {
    it('should send correct GET request and return validation result', async () => {
      const mockResponse: ValidateResponse = {
        valid: true,
        user_id: 'user-123',
        scope: 'api.inference',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await validateToken('test-token');

      expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/oauth/device/validate?token=test-token', {
        method: 'GET',
      });
      expect(result).toEqual(mockResponse);
    });

    it('should return invalid result for invalid token', async () => {
      const mockResponse: ValidateResponse = {
        valid: false,
        error: 'Token not found or expired',
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await validateToken('invalid-token');
      expect(result).toEqual(mockResponse);
    });
  });
});
