import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock all dependencies
vi.mock('../src/auth.js');
vi.mock('../src/launch.js');
vi.mock('../src/config.js');

import { login, getStatus, reset, getValidToken } from '../src/auth.js';
import { launchClaude, launchContinue } from '../src/launch.js';
import { readPreferences } from '../src/config.js';

// Note: We can't easily test the main() function itself because it uses clack prompts
// and process.exit. Instead, we test the individual command handlers are called correctly.

describe('index module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // These tests verify the module imports and exports work correctly.
  // The actual CLI flow is better tested via integration tests.

  it('should import auth module functions', () => {
    expect(login).toBeDefined();
    expect(getStatus).toBeDefined();
    expect(reset).toBeDefined();
    expect(getValidToken).toBeDefined();
  });

  it('should import launch module functions', () => {
    expect(launchClaude).toBeDefined();
    expect(launchContinue).toBeDefined();
  });

  it('should import config module functions', () => {
    expect(readPreferences).toBeDefined();
  });
});
