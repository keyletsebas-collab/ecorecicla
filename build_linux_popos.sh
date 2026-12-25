#!/usr/bin/env bash
# Compilador nativo para Linux Pop!_OS / Ubuntu / Debian (.deb amd64)
# Genera paquetes instalables para ReciminsaApp Central y Reciminsa Ops.
#
# Uso:
#   ./build_linux_popos.sh          # Compila Central + Ops
#   ./build_linux_popos.sh central  # Solo Central
#   ./build_linux_popos.sh ops      # Solo Ops

set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

TARGET="${1:-all}"

echo "=========================================================="
echo "🐧 COMPILADOR LINUX POP!_OS (.deb amd64) - RECIMINSA"
echo "=========================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js no encontrado. Instala con: sudo apt update && sudo apt install -y nodejs npm"
  exit 1
fi

if [ ! -d "node_modules/@electron/packager" ] || [ ! -d "node_modules/electron" ]; then
  echo "📦 Instalando dependencias de Electron..."
  npm install --no-audit --no-fund
fi

node scripts/build-linux-deb.js "$TARGET"

echo ""
echo "✅ Paquetes listos en: $ROOT_DIR/dist-linux/"
ls -lh "$ROOT_DIR/dist-linux/"*.deb 2>/dev/null || true
echo ""
echo "💡 Para instalar en Pop!_OS:"
echo "   sudo apt install ./dist-linux/reciminsaapp_1.18.0_amd64.deb"
echo "   sudo apt install ./dist-linux/reciminsa-ops_1.18.0_amd64.deb"
