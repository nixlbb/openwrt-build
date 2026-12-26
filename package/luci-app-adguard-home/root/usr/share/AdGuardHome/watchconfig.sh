#!/bin/sh

PATH="/usr/sbin:/usr/bin:/sbin:/bin"
configpath=$(uci get AdGuardHome.AdGuardHome.configpath 2>/dev/null)
[ -n "$configpath" ] || exit 0

count=0
max_tries=60
while [ "$count" -lt "$max_tries" ]
do
	sleep 10
	if [ -f "$configpath" ]; then
		/etc/init.d/AdGuardHome do_redirect 1
		break
	fi
	count=$((count + 1))
done
exit 0
