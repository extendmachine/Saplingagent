#!/bin/sh
set -eu

project_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
cd "$project_dir"
exec /bin/bash ./Saplingagent.sh "$@" install
