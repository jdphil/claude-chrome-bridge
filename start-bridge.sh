#!/bin/bash
#
# Claude Chrome Bridge - Linux Forwarder
#
# This script creates a Unix socket that forwards to the Windows bridge,
# allowing Claude Code to control Chrome on a remote Windows machine.
#
# Usage:
#   ./start-bridge.sh                    # Uses default/env settings
#   WINDOWS_IP=192.168.1.100 ./start-bridge.sh
#   ./start-bridge.sh stop               # Stop the forwarder
#   ./start-bridge.sh status             # Check status
#

set -e

# Configuration (override with environment variables)
WINDOWS_IP="${WINDOWS_IP:-}"
TCP_PORT="${TCP_PORT:-9222}"
SOCKET_PATH="/tmp/claude-mcp-browser-bridge-$(whoami)"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

log_info() { echo -e "${GREEN}[Bridge]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[Bridge]${NC} $1"; }
log_error() { echo -e "${RED}[Bridge]${NC} $1"; }

show_help() {
    cat << 'EOF'
Claude Chrome Bridge - Linux Forwarder

Usage:
    ./start-bridge.sh [command]

Commands:
    start       Start the forwarder (default if no command given)
    stop        Stop any running forwarder
    status      Check if forwarder is running
    help        Show this help message

Environment Variables:
    WINDOWS_IP  IP address of the Windows machine (required)
    TCP_PORT    Port on Windows bridge (default: 9222)

Examples:
    WINDOWS_IP=192.168.1.100 ./start-bridge.sh
    WINDOWS_IP=192.168.1.100 TCP_PORT=9333 ./start-bridge.sh
    ./start-bridge.sh stop
    ./start-bridge.sh status

EOF
}

check_dependencies() {
    if ! command -v socat &> /dev/null; then
        log_error "socat is not installed"
        echo ""
        echo "Install with:"
        echo "  Debian/Ubuntu: sudo apt install socat"
        echo "  RHEL/CentOS:   sudo dnf install socat"
        echo "  Arch Linux:    sudo pacman -S socat"
        exit 1
    fi
}

get_socat_pid() {
    pgrep -f "socat.*${SOCKET_PATH}" 2>/dev/null || true
}

stop_forwarder() {
    local pid=$(get_socat_pid)
    if [[ -n "$pid" ]]; then
        log_info "Stopping forwarder (PID: $pid)"
        kill "$pid" 2>/dev/null || true
        sleep 1
    fi

    if [[ -S "$SOCKET_PATH" ]]; then
        rm -f "$SOCKET_PATH"
    fi
}

show_status() {
    local pid=$(get_socat_pid)

    echo "Claude Chrome Bridge Status"
    echo "─────────────────────────────────────────"
    echo "Socket path: $SOCKET_PATH"

    if [[ -S "$SOCKET_PATH" ]]; then
        echo -e "Socket:      ${GREEN}exists${NC}"
    else
        echo -e "Socket:      ${YELLOW}not found${NC}"
    fi

    if [[ -n "$pid" ]]; then
        echo -e "Forwarder:   ${GREEN}running${NC} (PID: $pid)"
    else
        echo -e "Forwarder:   ${YELLOW}not running${NC}"
    fi

    if [[ -n "$WINDOWS_IP" ]]; then
        echo "Target:      $WINDOWS_IP:$TCP_PORT"
        if nc -z "$WINDOWS_IP" "$TCP_PORT" 2>/dev/null; then
            echo -e "Windows:     ${GREEN}reachable${NC}"
        else
            echo -e "Windows:     ${RED}not reachable${NC}"
        fi
    fi
    echo "─────────────────────────────────────────"
}

start_forwarder() {
    if [[ -z "$WINDOWS_IP" ]]; then
        log_error "WINDOWS_IP environment variable is required"
        echo ""
        echo "Usage: WINDOWS_IP=<windows-ip> $0"
        echo ""
        echo "Example: WINDOWS_IP=192.168.1.100 $0"
        exit 1
    fi

    check_dependencies

    # Stop any existing forwarder
    stop_forwarder

    # Test connectivity first
    log_info "Testing connection to $WINDOWS_IP:$TCP_PORT..."
    if ! nc -z -w 3 "$WINDOWS_IP" "$TCP_PORT" 2>/dev/null; then
        log_error "Cannot reach $WINDOWS_IP:$TCP_PORT"
        echo ""
        echo "Ensure:"
        echo "  1. Windows bridge is running (node windows-bridge.js)"
        echo "  2. Windows firewall allows port $TCP_PORT"
        echo "  3. IP address is correct"
        exit 1
    fi
    log_info "Connection test successful"

    # Start the forwarder
    log_info "Starting forwarder..."
    socat UNIX-LISTEN:"${SOCKET_PATH}",fork,mode=600 TCP:"${WINDOWS_IP}":"${TCP_PORT}" &
    local socat_pid=$!

    # Wait a moment and verify it started
    sleep 1
    if ! kill -0 "$socat_pid" 2>/dev/null; then
        log_error "Forwarder failed to start"
        exit 1
    fi

    # Verify socket was created
    if [[ ! -S "$SOCKET_PATH" ]]; then
        log_error "Socket was not created"
        kill "$socat_pid" 2>/dev/null || true
        exit 1
    fi

    echo ""
    log_info "Bridge started successfully!"
    echo ""
    echo "─────────────────────────────────────────"
    echo "  PID:     $socat_pid"
    echo "  Socket:  $SOCKET_PATH"
    echo "  Target:  $WINDOWS_IP:$TCP_PORT"
    echo "─────────────────────────────────────────"
    echo ""
    echo "Now run: claude --chrome"
    echo ""
    echo "To stop: $0 stop"
}

# Main
case "${1:-start}" in
    start)
        start_forwarder
        ;;
    stop)
        stop_forwarder
        log_info "Forwarder stopped"
        ;;
    status)
        show_status
        ;;
    help|--help|-h)
        show_help
        ;;
    *)
        log_error "Unknown command: $1"
        show_help
        exit 1
        ;;
esac
