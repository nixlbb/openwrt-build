#!/bin/sh

PATH="/usr/sbin:/usr/bin:/sbin:/bin"
HOSTS="$(uci -q get AdGuardHome.AdGuardHome.waitnet_hosts 2>/dev/null)"
[ -n "$HOSTS" ] || HOSTS="www.baidu.com 202.108.22.5 www.google.com 8.8.8.8"
MAX_WAIT=60
elapsed=0

while [ "$elapsed" -lt "$MAX_WAIT" ]; do
	for host in $HOSTS; do
		if ping -c 1 -W 1 -q "$host" >/dev/null 2>&1; then
			/etc/init.d/AdGuardHome force_reload
			exit 0
		fi
		elapsed=$((elapsed + 1))
		[ "$elapsed" -ge "$MAX_WAIT" ] && break
	done
	[ "$elapsed" -ge "$MAX_WAIT" ] && break
	sleep 3
	elapsed=$((elapsed + 3))
done

/etc/init.d/AdGuardHome force_reload
exit 0
