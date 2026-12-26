#!/bin/sh

. /usr/share/networkdiversion/utils.sh

test_url() {
	local url=$1
	local try=1
	[ -n "$2" ] && try=$2
	case "$try" in ''|*[!0-9]*) try=1 ;; esac
	local timeout=2
	[ -n "$3" ] && timeout=$3
	case "$timeout" in ''|*[!0-9]*|0) timeout=2 ;; esac
	local extra_params=$4
	/usr/bin/curl --help all 2>/dev/null | grep -q "\-\-retry-all-errors"
	[ $? -eq 0 ] && extra_params="--retry-all-errors ${extra_params}"
	local max_time=$((timeout + 3))
	# shellcheck disable=SC2086
	status=$(/usr/bin/curl -I -o /dev/null -skL $extra_params --connect-timeout "${timeout}" --max-time "${max_time}" --retry "${try}" -w '%{http_code}' "$url") || status=000
	[ -n "$status" ] || status=000
	case "$status" in
		204|\
		200)
			status=200
		;;
	esac
	echo $status
}

url_test_node() (
	local node_id=$1
	local proto=$(config_n_get "${node_id}" protocol | tr 'A-Z' 'a-z')
	local tr=$(config_n_get "${node_id}" transport "$(config_n_get "${node_id}" network)" | tr 'A-Z' 'a-z')
	case "$proto" in
		hysteria|hysteria2|wireguard|masque)
			echo "udp:0"
			return 1
			;;
	esac
	case "$tr" in
		kcp)
			echo "udp:0"
			return 1
			;;
	esac
	local addr=$(config_n_get "${node_id}" address)
	local port=$(config_n_get "${node_id}" port)
	if [ -z "$addr" ] || [ -z "$port" ]; then
		echo "fail:0"
		return 1
	fi
	case "$port" in
		''|*[!0-9]*) echo "fail:0"; return 1 ;;
	esac
	local target="$addr"
	case "$addr" in
		*:*)
			case "$addr" in
				\[*) target="$addr" ;;
				*) target="[$addr]" ;;
			esac
		;;
	esac
	# Directly test TCP connect latency to the node server (no external probe URL)
	local t=$(/usr/bin/curl -s -o /dev/null --connect-timeout 3 --max-time 3 -w "%{time_connect}" "http://${target}:${port}" 2>/dev/null)
	if [ -n "$t" ] && [ "$t" != "0" ] && [ "$t" != "0.000000" ] && [ "$t" != "0.000" ]; then
		echo "tcp:${t}"
		return 0
	fi
	echo "fail:0"
	return 1
)

arg1=$1
[ $# -gt 0 ] && shift
case $arg1 in
test_url)
	test_url "$@"
	;;
url_test_node)
	url_test_node "$@"
	;;
esac
