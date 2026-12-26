#!/bin/sh

PATH="/usr/sbin:/usr/bin:/sbin:/bin"
FLAG="/var/run/AdGuardHomesyslog"
TMPLOG="/tmp/AdGuardHometmp.log"

logread -e AdGuardHome > "$TMPLOG"
logread -e AdGuardHome -f </dev/null >> "$TMPLOG" &
pid=$!
trap 'kill "$pid" 2>/dev/null; rm -f "$TMPLOG" "$FLAG"; exit 0' EXIT INT TERM

echo "1" > "$FLAG"
while true
do
	sleep 12
	watchdog=$(cat "$FLAG" 2>/dev/null)
	if [ "${watchdog}x" = "0x" ] || [ ! -f "$FLAG" ]; then
		kill "$pid" 2>/dev/null
		rm -f "$TMPLOG" "$FLAG"
		exit 0
	else
		echo "0" > "$FLAG"
	fi
done
