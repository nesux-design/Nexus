# Android connector

This connector uses Termux as the local Android shell and sends selected commands to the PC-hosted cloud runner.

## Install

In Termux:

```bash
pkg update
pkg install bash curl python
mkdir -p "$HOME/.local/bin"
```

Copy the `aether` script into `$HOME/.local/bin/aether`, then:

```bash
chmod +x "$HOME/.local/bin/aether"
```

Configure the private runner URL and token in your local Termux shell profile (not in Git):

```bash
export AETHER_URL="https://your-private-access-host"
export AETHER_API_TOKEN="your-long-random-token"
export AETHER_USER_ID="akhil"
```

After reconnecting the shell:

```bash
aether exec "python3 --version"
aether files .
aether read notes.txt
```

For commands that should run directly on Android, use the normal Termux shell. For commands sent to the PC, use `aether exec`.
