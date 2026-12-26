#!/bin/sh

lines="$1"
target="$2"

case "$lines" in
	''|*[!0-9]*)
		echo "usage: $0 <lines> <file>" >&2
		exit 1
		;;
esac

[ -f "$target" ] || exit 0

tmpfile=$(mktemp "${target}.tail.XXXXXX" 2>/dev/null) || tmpfile=$(mktemp /tmp/tailtmp.XXXXXX) || exit 1
trap 'rm -f "$tmpfile"' EXIT INT TERM

tail -n "$lines" "$target" > "$tmpfile" && cat "$tmpfile" > "$target"
