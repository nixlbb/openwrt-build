#!/bin/sh

checkmd5() {
	local nowmd5 lastmd5
	[ -f /etc/hosts ] || return 0
	nowmd5=$(md5sum /etc/hosts 2>/dev/null)
	nowmd5=${nowmd5%% *}
	lastmd5=$(uci get AdGuardHome.AdGuardHome.hostsmd5 2>/dev/null)
	if [ "$nowmd5" != "$lastmd5" ]; then
		uci set AdGuardHome.AdGuardHome.hostsmd5="$nowmd5"
		uci commit AdGuardHome
		[ "$1" = "noreload" ] || /etc/init.d/AdGuardHome reload
	fi
}

strip_managed_block() {
	[ -f /etc/hosts ] || return 0
	local outtmp
	outtmp=$(mktemp /tmp/hosts_clean.XXXXXX) || return 1
	awk '
		$0 == "#programaddstart" {
			start_seen = 1
			buf_n = 0
			next
		}
		start_seen {
			if ($0 == "#programaddend") {
				start_seen = 0
				buf_n = 0
				next
			}
			buf[++buf_n] = $0
			next
		}
		{ print }
		END {
			if (start_seen) {
				for (i = 1; i <= buf_n; i++) print buf[i]
			}
		}
	' /etc/hosts > "$outtmp" && cat "$outtmp" > /etc/hosts
	local rc=$?
	rm -f "$outtmp"
	return $rc
}

if [ "$1" = "del" ]; then
	strip_managed_block
	checkmd5 "$2"
	exit 0
fi

tmpfile=$(mktemp /tmp/tmphost.XXXXXX) || exit 1
trap 'rm -f "$tmpfile"' EXIT INT TERM

/usr/bin/awk -v out="$tmpfile" 'BEGIN{
while ((getline < "/tmp/dhcp.leases") > 0)
{
    if ($4 != "" && $4 != "*") a[$2]=$4;
}
while (("ip -6 neighbor show | grep -v fe80" | getline) > 0)
{
    if (a[$5] && a[$5] != "*") { print $1" "a[$5] > out; }
}
print "#programaddend" > out;
}'

strip_managed_block || exit 1
echo "#programaddstart" >> /etc/hosts
cat "$tmpfile" >> /etc/hosts

checkmd5 "$2"
