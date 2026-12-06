#!/usr/bin/env bash
# Deploy the static site to an nginx web root.
#
# Usage:
#   sudo bash deploy/install.sh [destination]
#
# Defaults:
#   destination = /var/www/html/wow-forever
#   backup root = /var/backups/wow-forever
#   web user/group = www-data (override with WEB_USER / WEB_GROUP)
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行：sudo bash $0 [destination]"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$SCRIPT_DIR/.." && pwd)"
DST="${1:-/var/www/html/wow-forever}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/wow-forever}"
WEB_USER="${WEB_USER:-www-data}"
WEB_GROUP="${WEB_GROUP:-www-data}"

if [ ! -f "$SRC/index.html" ]; then
  echo "缺少站点文件：$SRC/index.html"
  exit 1
fi

if [ -e "$DST" ] && [ ! -d "$DST" ]; then
  echo "$DST 已存在且不是目录，停止。"
  exit 1
fi

if [ -d "$DST" ]; then
  mkdir -p "$BACKUP_ROOT"
  ts="$(date +%Y%m%d-%H%M%S)"
  cp -a "$DST" "$BACKUP_ROOT/$ts"
  echo "已备份旧版本：$BACKUP_ROOT/$ts"
  rm -rf "$DST"
fi

install -d -m 755 "$DST"
for item in index.html share.jpg assets data; do
  cp -a "$SRC/$item" "$DST"/
done

if id "$WEB_USER" >/dev/null 2>&1; then
  chown -R "$WEB_USER:$WEB_GROUP" "$DST"
fi
find "$DST" -type d -exec chmod 755 {} +
find "$DST" -type f -exec chmod 644 {} +

echo "部署完成：$DST"
echo "静态文件数：$(find "$DST" -type f | wc -l)"
