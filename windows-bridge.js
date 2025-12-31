#!/usr/bin/env node
/**
 * Windows Bridge for Claude Code Remote Browser Control
 *
 * This bridges TCP connections from a remote Linux machine to the local
 * Claude MCP browser socket on Windows via named pipes.
 *
 * Usage:
 *   node windows-bridge.js [--port=9222] [--host=0.0.0.0]
 *
 * Environment variables:
 *   TCP_PORT - Port to listen on (default: 9222)
 *   TCP_HOST - Interface to bind to (default: 0.0.0.0)
 */

const net = require('net');
const os = require('os');

// Configuration with environment variable support
const args = parseArgs(process.argv.slice(2));
const TCP_PORT = args.port || parseInt(process.env.TCP_PORT) || 9222;
const TCP_HOST = args.host || process.env.TCP_HOST || '0.0.0.0';

// Windows named pipe path (Claude uses this pattern)
const username = os.userInfo().username;
const PIPE_PATH = `\\\\.\\pipe\\claude-mcp-browser-bridge-${username}`;

// Connection tracking
let activeConnections = 0;
let totalConnections = 0;

// Parse command line arguments
function parseArgs(argv) {
  const result = {};
  for (const arg of argv) {
    if (arg.startsWith('--port=')) {
      result.port = parseInt(arg.slice(7));
    } else if (arg.startsWith('--host=')) {
      result.host = arg.slice(7);
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }
  }
  return result;
}

function printHelp() {
  console.log(`
Claude Chrome Bridge - Windows Side

Usage: node windows-bridge.js [options]

Options:
  --port=PORT   TCP port to listen on (default: 9222)
  --host=HOST   Interface to bind to (default: 0.0.0.0)
  --help, -h    Show this help message

Environment Variables:
  TCP_PORT      Same as --port
  TCP_HOST      Same as --host

Examples:
  node windows-bridge.js
  node windows-bridge.js --port=9333
  node windows-bridge.js --host=192.168.1.100 --port=9222
`);
}

function printBanner() {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║       Claude Code Windows Bridge - Remote Browser Control    ║
╠══════════════════════════════════════════════════════════════╣
║  Bridges remote Claude Code to local Chrome extension        ║
╚══════════════════════════════════════════════════════════════╝
`);
}

function log(level, message) {
  const timestamp = new Date().toISOString().slice(11, 19);
  const prefix = {
    info: '[Bridge]',
    warn: '[Bridge] ⚠',
    error: '[Bridge] ✗',
    success: '[Bridge] ✓'
  }[level] || '[Bridge]';

  console.log(`${timestamp} ${prefix} ${message}`);
}

// Check if Chrome extension native host is running
function checkNativeHost() {
  return new Promise((resolve) => {
    const client = net.connect(PIPE_PATH, () => {
      log('success', 'Claude native host pipe is available');
      client.end();
      resolve(true);
    });

    client.on('error', (err) => {
      log('warn', `Pipe check failed: ${err.message}`);
      resolve(false);
    });

    client.setTimeout(2000, () => {
      client.destroy();
      resolve(false);
    });
  });
}

// Handle individual TCP connections
function handleConnection(tcpSocket) {
  const clientAddr = `${tcpSocket.remoteAddress}:${tcpSocket.remotePort}`;
  activeConnections++;
  totalConnections++;

  log('info', `Client connected: ${clientAddr} (active: ${activeConnections})`);

  let pipeSocket = null;
  let connected = false;

  // Connect to the local Claude pipe
  pipeSocket = net.connect(PIPE_PATH, () => {
    connected = true;
    log('info', `Pipe connected for ${clientAddr}`);

    // Bidirectional forwarding
    tcpSocket.pipe(pipeSocket);
    pipeSocket.pipe(tcpSocket);
  });

  pipeSocket.on('error', (err) => {
    log('error', `Pipe error for ${clientAddr}: ${err.message}`);
    if (!connected) {
      log('warn', 'Ensure Chrome is running with Claude extension enabled');
    }
    tcpSocket.end();
  });

  tcpSocket.on('error', (err) => {
    if (err.code !== 'ECONNRESET') {
      log('error', `TCP error for ${clientAddr}: ${err.message}`);
    }
    if (pipeSocket) pipeSocket.destroy();
  });

  tcpSocket.on('close', () => {
    activeConnections--;
    log('info', `Client disconnected: ${clientAddr} (active: ${activeConnections})`);
    if (pipeSocket) pipeSocket.destroy();
  });

  pipeSocket.on('close', () => {
    tcpSocket.destroy();
  });

  // Set TCP keepalive
  tcpSocket.setKeepAlive(true, 30000);
}

// Create TCP server
const server = net.createServer(handleConnection);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log('error', `Port ${TCP_PORT} is already in use`);
    log('info', 'Another instance may be running, or use --port to specify a different port');
  } else if (err.code === 'EACCES') {
    log('error', `Permission denied for port ${TCP_PORT}`);
    log('info', 'Try a port number above 1024, or run as administrator');
  } else {
    log('error', `Server error: ${err.message}`);
  }
  process.exit(1);
});

// Start the server
async function start() {
  printBanner();

  log('info', `Username: ${username}`);
  log('info', `Pipe path: ${PIPE_PATH}`);
  log('info', `Binding to: ${TCP_HOST}:${TCP_PORT}`);
  console.log('');

  // Check if native host is available
  const hostAvailable = await checkNativeHost();

  if (!hostAvailable) {
    console.log(`
${'-'.repeat(60)}
Native host pipe not found. Before connections will work:

  1. Ensure Google Chrome is running
  2. Verify Claude extension is installed and enabled
  3. Run Claude Code locally once to initialize the native host
     (on Windows: claude --chrome)
  4. Restart Chrome if you just installed the extension

The bridge will start anyway and wait for connections...
${'-'.repeat(60)}
`);
  }

  server.listen(TCP_PORT, TCP_HOST, () => {
    const linuxUser = '<your-linux-user>';
    const windowsIP = getLocalIP() || '<this-windows-ip>';

    console.log(`
${'-'.repeat(60)}
TCP server listening on ${TCP_HOST}:${TCP_PORT}

On your Linux machine, run:

  # Remove any existing socket
  rm -f /tmp/claude-mcp-browser-bridge-${linuxUser}

  # Start the forwarder
  socat UNIX-LISTEN:/tmp/claude-mcp-browser-bridge-${linuxUser},fork,mode=600 \\
        TCP:${windowsIP}:${TCP_PORT} &

Then run Claude Code with: claude --chrome
${'-'.repeat(60)}

Waiting for connections... (Press Ctrl+C to stop)
`);
  });
}

// Get local IP address for display
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

// Status display on SIGUSR1 (Windows doesn't support this, but useful for testing)
if (process.platform !== 'win32') {
  process.on('SIGUSR1', () => {
    log('info', `Status: ${activeConnections} active, ${totalConnections} total connections`);
  });
}

// Graceful shutdown
function shutdown() {
  console.log('');
  log('info', 'Shutting down...');

  server.close(() => {
    log('info', `Handled ${totalConnections} total connections`);
    process.exit(0);
  });

  // Force exit after 5 seconds
  setTimeout(() => {
    log('warn', 'Forcing exit after timeout');
    process.exit(1);
  }, 5000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Handle Windows-specific signals
if (process.platform === 'win32') {
  const readline = require('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  rl.on('SIGINT', shutdown);
}

// Start the bridge
start();
