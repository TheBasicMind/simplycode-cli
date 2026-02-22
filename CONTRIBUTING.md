# Contributing to SimplyCode CLI

Thanks for your interest in contributing! This guide will help you get set up.

## Development setup

```bash
git clone https://github.com/TheBasicMind/simplycode-cli.git
cd simplycode-cli
npm install
```

### Running tests

```bash
npm test              # Run tests once
npm run test:watch    # Watch mode
```

### Building

```bash
npm run build         # TypeScript compile
npm run bundle        # Bundle for distribution
npm run build:binaries  # Build standalone binaries for all platforms
```

## Code style

- **TypeScript** with strict mode enabled
- **ESM** modules (`"type": "module"` in package.json)
- **Vitest** for testing
- Keep functions focused — one responsibility per function
- Write tests for new functionality

## Submitting changes

1. Fork the repository
2. Create a feature branch (`git checkout -b my-feature`)
3. Write tests for your changes
4. Make your changes and ensure all tests pass (`npm test`)
5. Commit with a clear message describing the change
6. Open a pull request against `main`

## Notes

The SimplyCode CLI is also developed in a private monorepo. Pull requests submitted here are reviewed and synced upstream. This means:

- Your PR may be slightly modified when synced to maintain consistency with the broader project
- Response times may vary as PRs are reviewed in the context of the full project
- All contributions are welcome and appreciated regardless
