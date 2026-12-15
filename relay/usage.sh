#!/usr/bin/env bash
# Who used the relay over the last week, and how much. Run it on the VPS:
#   sudo bash relay/usage.sh
set -euo pipefail
cd "$(dirname "$0")"
docker compose exec -T relay wget -qO- http://127.0.0.1:8081/
