#!/bin/sh

lines="$1"
target="$2"

case "$lines" in
	''|*[!0-9]*)
		echo "usage: $0 <lines> <file>" >&2
		exit 1
		;;
esac

[ -n "$target" ] || exit 1
case "$target" in
	*..*) echo "invalid target path" >&2; exit 1 ;;
esac
[ -f "$target" ] || exit 0

tmpfile=$(mktemp "${target}.tail.XXXXXX" 2>/dev/null) || tmpfile=$(mktemp /tmp/tailtmp.XXXXXX) || exit 1
trap 'rm -f "$tmpfile"' EXIT INT TERM

if tail -n "$lines" "$target" > "$tmpfile"; then
	mv -f "$tmpfile" "$target" 2>/dev/null || cat "$tmpfile" > "$target"
else
	exit 1
fi
