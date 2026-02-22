# SimplyCode CLI

[![CI](https://github.com/TheBasicMind/simplycode-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/TheBasicMind/simplycode-cli/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](https://github.com/TheBasicMind/simplycode-cli/releases)

Launch coding agents (Claude Code, Continue) configured to use the SimplyCode gateway for affordable LLM inference.

## Installation

### Download binary (recommended)

Download the latest binary for your platform from the [releases page](https://github.com/TheBasicMind/simplycode-cli/releases/latest):

```bash
# macOS (Apple Silicon)
curl -L -o simplycode https://github.com/TheBasicMind/simplycode-cli/releases/latest/download/simplycode-macos-arm64
chmod +x simplycode
sudo mv simplycode /usr/local/bin/

# macOS (Intel)
curl -L -o simplycode https://github.com/TheBasicMind/simplycode-cli/releases/latest/download/simplycode-macos-x64
chmod +x simplycode
sudo mv simplycode /usr/local/bin/

# Linux (x64)
curl -L -o simplycode https://github.com/TheBasicMind/simplycode-cli/releases/latest/download/simplycode-linux-x64
chmod +x simplycode
sudo mv simplycode /usr/local/bin/

# Windows (x64)
# Download simplycode-win-x64.exe from the releases page
```

### Build from source

```bash
git clone https://github.com/TheBasicMind/simplycode-cli.git
cd simplycode-cli
npm install
npm run build
node dist/index.js
```

## Usage

```
simplycode                      Launch your preferred coding CLI
scode                           Short alias (all flags work the same)
simplycode --resume             Resume last conversation (or show picker)
simplycode --resume <id>        Resume a specific conversation by ID
simplycode --login              Authenticate via device code flow
simplycode --status             Show auth status and usage
simplycode --reset              Reset all credentials and preferences
simplycode --continue           Force launch Continue (bypass preference)
simplycode --gateway <url>      Set gateway URL (saved to ~/.simplycode/config.json)
simplycode --import-limit <N>   Max conversations to import/export (default: 5)
simplycode --help               Show this help message
```

### First run

On first run, you'll be prompted to:
1. Log in via the device code flow
2. Choose between Claude Code (recommended) and Continue as your default coding CLI

Your preference is saved for subsequent runs.

### Configuring the gateway

By default the CLI connects to the SimplyCode gateway. To point at a different gateway:

```bash
simplycode --gateway https://your-gateway-url.example.com
```

The URL is saved to `~/.simplycode/config.json` and used for all subsequent runs.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up a development environment and submit changes.

## License

[MIT](LICENSE)
