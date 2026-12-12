#!/bin/sh
set -eu

if [ "$#" -gt 1 ]; then
  printf 'Usage: %s [stage-id]\n' "$0" >&2
  exit 2
fi

export npm_config_registry=https://registry.npmjs.org/
if ! npm whoami >/dev/null 2>&1; then
  npm login
fi

stage_id=${1:-}
if [ -z "$stage_id" ]; then
  npm stage list pockpi
  printf 'Stage ID to review (Enter to cancel): '
  IFS= read -r stage_id
  [ -n "$stage_id" ] || exit 0
fi

stage=$(npm stage view --json -- "$stage_id")
version=$(printf '%s\n' "$stage" | node -e '
  const stage = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (stage.packageName !== "pockpi" || !stage.version) {
    throw new Error("Expected a staged pockpi release");
  }
  console.log(stage.version);
')
printf '%s\n' "$stage"
printf 'Publish pockpi@%s to npm? [y/N] ' "$version"
IFS= read -r confirm
case "$confirm" in
  y|Y) npm stage approve -- "$stage_id" ;;
  *) printf 'Approval cancelled.\n'; exit 0 ;;
esac

npm view "pockpi@$version" version --prefer-online
