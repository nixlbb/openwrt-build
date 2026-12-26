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
	outtmp=$(mktemp /etc/hosts.clean.XXXXXX 2>/dev/null) || outtmp=$(mktemp /tmp/hosts_clean.XXXXXX) || return 1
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
	' /etc/hosts > "$outtmp" && chmod 644 "$outtmp" 2>/dev/null && mv -f "$outtmp" /etc/hosts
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
newfile=$(mktemp /etc/hosts.new.XXXXXX 2>/dev/null) || newfile=$(mktemp /tmp/hosts_new.XXXXXX) || { rm -f "$tmpfile"; exit 1; }
trap 'rm -f "$tmpfile" "$newfile"' EXIT INT TERM

/usr/bin/awk -v out="$tmpfile" 'BEGIN{
count = 0
while ((getline < "/tmp/dhcp.leases") > 0)
{
    if ($4 != "" && $4 != "*" && $2 ~ /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/) a[tolower($2)]=$4;
}
while (("ip -6 neighbor show" | getline) > 0)
{
    ip = $1
    mac = tolower($5)
    if (ip ~ /^fe80:/i || ip !~ /^[0-9a-fA-F:]+$/) continue
    if (mac ~ /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/ && a[mac] && a[mac] != "*") {
        print ip " " a[mac] > out
        count++
    }
}
}'

strip_managed_block || exit 1
if [ -s "$tmpfile" ]; then
	{
		[ -f /etc/hosts ] && cat /etc/hosts
		echo "#programaddstart"
		cat "$tmpfile"
		echo "#programaddend"
	} > "$newfile" && chmod 644 "$newfile" 2>/dev/null && mv -f "$newfile" /etc/hosts || exit 1
fi

checkmd5 "$2"
