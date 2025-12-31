# Claude Code Remote Browser Bridge

A network bridge that allows Claude Code running on a Linux machine to control Chrome browser on a remote Windows machine via the Claude Chrome extension.

## Overview

Claude Code uses Chrome's Native Messaging API to communicate with the Claude Chrome extension. Native Messaging is a local IPC mechanism using stdin/stdout pipes, which doesn't work across machines. This bridge solution tunnels the communication over TCP.

### Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           LINUX MACHINE (192.168.1.208)                     │
│                                                                             │
│  ┌─────────────┐      ┌──────────────────────────────────────────┐         │
│  │ Claude Code │ ───► │ Unix Socket                              │         │
│  │    CLI      │      │ /tmp/claude-mcp-browser-bridge-{user}    │         │
│  └─────────────┘      └──────────────────────────────────────────┘         │
│                                        │                                    │
│                                        ▼                                    │
│                        ┌───────────────────────────────┐                   │
│                        │ socat                         │                   │
│                        │ UNIX-LISTEN → TCP forward     │                   │
│                        └───────────────────────────────┘                   │
│                                        │                                    │
└────────────────────────────────────────┼────────────────────────────────────┘
                                         │ TCP:9222
                                         ▼
┌────────────────────────────────────────┼────────────────────────────────────┐
│                           WINDOWS MACHINE (192.168.1.209)                   │
│                                        │                                    │
│                        ┌───────────────────────────────┐                   │
│                        │ windows-bridge.js             │                   │
│                        │ TCP:9222 listener             │                   │
│                        └───────────────────────────────┘                   │
│                                        │                                    │
│                                        ▼                                    │
│                        ┌───────────────────────────────┐                   │
│                        │ Windows Named Pipe            │                   │
│                        │ \\.\pipe\claude-mcp-browser-  │                   │
│                        │ bridge-{username}             │                   │
│                        └───────────────────────────────┘                   │
│                                        │                                    │
│                                        ▼                                    │
│                        ┌───────────────────────────────┐                   │
│                        │ Claude Chrome Extension       │                   │
│                        │ (Native Messaging Host)       │                   │
│                        └───────────────────────────────┘                   │
│                                        │                                    │
│                                        ▼                                    │
│                        ┌───────────────────────────────┐                   │
│                        │ Google Chrome Browser         │                   │
│                        └───────────────────────────────┘                   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Prerequisites

### Windows Machine
- Google Chrome installed
- Claude Chrome extension installed (version 1.0.36+)
- Node.js installed
- Claude Code used at least once locally to initialize the native messaging host

### Linux Machine
- Claude Code CLI installed (version 2.0.73+)
- `socat` utility installed (`apt install socat`)
- Network access to Windows machine on port 9222

## Setup Instructions

### Step 1: Windows Bridge Script

Save this as `windows-bridge.js` on the Windows machine:

```javascript
#!/usr/bin/env node
/**
 * Windows Bridge for Claude Code Remote Browser Control
 *
 * This bridges TCP connections from a remote Linux machine to the local
 * Claude MCP browser socket on Windows.
 */

const net = require('net');
const os = require('os');

const TCP_PORT = 9222;
const TCP_HOST = '0.0.0.0';

const username = os.userInfo().username;
const PIPE_PATH = `\\\\.\\pipe\\claude-mcp-browser-bridge-${username}`;

console.log(`
╔══════════════════════════════════════════════════════════════╗
║       Claude Code Windows Bridge - Remote Browser Control    ║
╠══════════════════════════════════════════════════════════════╣
║  This bridges remote Claude Code to local Chrome extension   ║
╚══════════════════════════════════════════════════════════════╝
`);

console.log(`[Bridge] Username: ${username}`);
console.log(`[Bridge] Pipe path: ${PIPE_PATH}`);
console.log(`[Bridge] TCP port: ${TCP_PORT}`);

function checkNativeHost() {
  return new Promise((resolve) => {
    const client = net.connect(PIPE_PATH, () => {
      console.log('[Bridge] Successfully connected to Claude native host pipe!');
      client.end();
      resolve(true);
    });

    client.on('error', (err) => {
      console.log(`[Bridge] Pipe not available: ${err.message}`);
      resolve(false);
    });

    client.setTimeout(1000, () => {
      client.destroy();
      resolve(false);
    });
  });
}

const server = net.createServer((tcpSocket) => {
  const clientAddr = `${tcpSocket.remoteAddress}:${tcpSocket.remotePort}`;
  console.log(`[Bridge] Remote client connected: ${clientAddr}`);

  const pipeSocket = net.connect(PIPE_PATH, () => {
    console.log(`[Bridge] Connected to Claude pipe for ${clientAddr}`);
    tcpSocket.pipe(pipeSocket);
    pipeSocket.pipe(tcpSocket);
  });

  pipeSocket.on('error', (err) => {
    console.error(`[Bridge] Pipe error for ${clientAddr}: ${err.message}`);
    console.log('[Bridge] Make sure Chrome is running with the Claude extension!');
    tcpSocket.end();
  });

  tcpSocket.on('error', (err) => {
    console.error(`[Bridge] TCP error for ${clientAddr}: ${err.message}`);
    pipeSocket.destroy();
  });

  tcpSocket.on('close', () => {
    console.log(`[Bridge] Remote client disconnected: ${clientAddr}`);
    pipeSocket.destroy();
  });

  pipeSocket.on('close', () => {
    tcpSocket.destroy();
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[Bridge] Port ${TCP_PORT} is already in use!`);
  } else {
    console.error('[Bridge] Server error:', err);
  }
  process.exit(1);
});

async function start() {
  const hostAvailable = await checkNativeHost();

  if (!hostAvailable) {
    console.log(`
[Bridge] ⚠ Claude native host pipe not found!

Make sure:
1. Chrome is running
2. Claude extension is installed and enabled
3. You've used Claude Code at least once to initialize the native host

The bridge will still start and wait for connections...
`);
  }

  server.listen(TCP_PORT, TCP_HOST, () => {
    console.log(`
[Bridge] ✓ TCP server listening on ${TCP_HOST}:${TCP_PORT}

Ready for remote connections!

Press Ctrl+C to stop.
`);
  });
}

start();

process.on('SIGINT', () => {
  console.log('\n[Bridge] Shutting down...');
  server.close(() => process.exit(0));
});
```

### Step 2: Start Windows Bridge

On the Windows machine:

```cmd
node windows-bridge.js
```

Ensure:
1. Chrome is running
2. Claude Chrome extension is installed and enabled
3. Windows Firewall allows port 9222 (or temporarily disable for testing)

### Step 3: Linux Socket Forwarder

On the Linux machine, create the Unix socket that forwards to Windows:

```bash
# Configuration
WINDOWS_IP="192.168.1.209"
TCP_PORT="9222"
LINUX_USER=$(whoami)
SOCKET_PATH="/tmp/claude-mcp-browser-bridge-${LINUX_USER}"

# Remove old socket if exists
rm -f "${SOCKET_PATH}"

# Start the forwarder
socat UNIX-LISTEN:${SOCKET_PATH},fork,mode=600 TCP:${WINDOWS_IP}:${TCP_PORT} &

# Verify
ls -la "${SOCKET_PATH}"
```

### Step 4: Verify Connection

Check the bridge is working:

```bash
# On Linux, test TCP connection to Windows
nc -zv 192.168.1.209 9222

# Check socat is running
ps aux | grep socat

# Check socket exists
ls -la /tmp/claude-mcp-browser-bridge-*
```

### Step 5: Use Claude Code with Chrome

```bash
claude --chrome
```

Or use the `/chrome` command within Claude Code to manage the connection.

## Automation

### Linux Startup Script

Save as `~/bin/start-chrome-bridge.sh`:

```bash
#!/bin/bash
# Start Claude Chrome bridge to Windows

WINDOWS_IP="${WINDOWS_IP:-192.168.1.209}"
TCP_PORT="${TCP_PORT:-9222}"
SOCKET_PATH="/tmp/claude-mcp-browser-bridge-$(whoami)"

# Kill existing forwarder
pkill -f "socat.*claude-mcp-browser-bridge" 2>/dev/null

# Remove old socket
rm -f "${SOCKET_PATH}"

# Start forwarder
socat UNIX-LISTEN:${SOCKET_PATH},fork,mode=600 TCP:${WINDOWS_IP}:${TCP_PORT} &

echo "Bridge started: ${SOCKET_PATH} → ${WINDOWS_IP}:${TCP_PORT}"
```

### Windows Startup (Task Scheduler or Startup Folder)

Create a batch file `start-bridge.bat`:

```batch
@echo off
cd /d "C:\path\to\bridge"
node windows-bridge.js
```

## Troubleshooting

### Connection Refused on Linux

```bash
# Check Windows bridge is running
nc -zv 192.168.1.209 9222

# Check Windows firewall
# On Windows: netsh advfirewall firewall add rule name="Claude Bridge" dir=in action=allow protocol=TCP localport=9222
```

### Pipe Not Found on Windows

```
[Bridge] Pipe not available: connect ENOENT \\.\pipe\claude-mcp-browser-bridge-username
```

Solutions:
1. Ensure Chrome is running
2. Ensure Claude extension is installed and enabled
3. Run Claude Code locally on Windows once to initialize the native messaging host
4. Restart Chrome after installing the extension

### Socket Permission Denied on Linux

```bash
# Check socket permissions
ls -la /tmp/claude-mcp-browser-bridge-*

# Should show: srw------- (socket, user read/write only)
# If wrong user owns it:
rm /tmp/claude-mcp-browser-bridge-*
# Then restart the forwarder
```

### socat Not Installed

```bash
# Debian/Ubuntu
sudo apt install socat

# RHEL/CentOS
sudo yum install socat

# Arch
sudo pacman -S socat
```

## Network Configuration

| Machine | IP Address | Port | Service |
|---------|------------|------|---------|
| Linux | 192.168.1.208 | - | Claude Code CLI |
| Windows | 192.168.1.209 | 9222 | Bridge TCP listener |

### Firewall Rules

**Windows:**
```cmd
netsh advfirewall firewall add rule name="Claude Bridge" dir=in action=allow protocol=TCP localport=9222
```

**Linux (if using ufw):**
```bash
# Usually not needed - outbound connections are allowed by default
```

## Security Considerations

1. **Port 9222 is open** - Only expose on trusted networks
2. **No authentication** - Anyone who can reach port 9222 can send commands
3. **Consider SSH tunnel** for remote/untrusted networks:

```bash
# More secure: SSH tunnel instead of direct TCP
ssh -L 9222:localhost:9222 user@windows-machine
# Then use localhost:9222 as the target
```

## Version Requirements

| Component | Minimum Version |
|-----------|-----------------|
| Claude Code CLI | 2.0.73+ |
| Claude Chrome Extension | 1.0.36+ |
| Node.js (Windows) | 16+ |
| socat (Linux) | Any recent version |

## How It Works (Technical Details)

1. **Claude Code** writes to the Unix socket `/tmp/claude-mcp-browser-bridge-{user}`
2. **socat** forwards socket data to TCP `192.168.1.209:9222`
3. **windows-bridge.js** receives TCP and forwards to Windows named pipe
4. **Named pipe** `\\.\pipe\claude-mcp-browser-bridge-{user}` connects to Chrome extension
5. **Chrome extension** executes browser commands and returns results
6. Response flows back through the same path

The protocol is JSON-based Native Messaging format with 4-byte length prefix.

## Limitations

- **Latency**: Network round-trip adds delay vs local execution
- **Single connection**: One Claude Code session at a time per bridge
- **Chrome only**: Doesn't work with Brave, Arc, or other browsers
- **No headless**: Requires visible Chrome window on Windows

## Related Files

- `windows-bridge.js` - Windows TCP to pipe bridge
- `start-chrome-bridge.sh` - Linux startup script
- This file: `BRIDGE.md` - Documentation
