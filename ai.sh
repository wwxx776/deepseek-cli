#!/usr/bin/env sh
# ai "问题"  →  调 DeepSeek（封装同目录的 ai.js）
exec node "$(dirname "$0")/ai.js" "$@"
