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
	case "$url" in
		http://*|https://*) ;;
		*) echo "000"; return 0 ;;
	esac
	local extra_params=$4
	local max_time=$((timeout + 3))
	local retry_all=0
	/usr/bin/curl --help all 2>/dev/null | grep -q "\-\-retry-all-errors" && retry_all=1
	set -- -I -o /dev/null -sL --proto '=http,https' --proto-redir '=http,https' --connect-timeout "${timeout}" --max-time "${max_time}" --retry "${try}" -w '%{http_code}'
	[ "$retry_all" = "1" ] && set -- --retry-all-errors "$@"
	if [ -n "$extra_params" ]; then
		local _expect_proxy=0
		for _ep in $extra_params; do
			if [ "$_expect_proxy" = "1" ]; then
				case "$_ep" in
					http://*|https://*|socks5://*|socks5h://*) set -- "$@" "-x" "$_ep" ;;
				esac
				_expect_proxy=0
			elif [ "$_ep" = "-x" ]; then
				_expect_proxy=1
			fi
		done
	fi
	status=$(/usr/bin/curl "$@" "$url") || status=000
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
	# Directly test TCP connect latency without sending plaintext HTTP payload when nc is unavailable
	local t=$(/usr/bin/curl -s -o /dev/null --connect-timeout 3 --max-time 3 -w "%{time_connect}" "telnet://${target}:${port}" 2>/dev/null)
	if [ -z "$t" ] || [ "$t" = "0" ] || [ "$t" = "0.000000" ] || [ "$t" = "0.000" ]; then
		t=$(/usr/bin/curl -s -o /dev/null --connect-timeout 3 --max-time 3 -w "%{time_connect}" "http://${target}:${port}" 2>/dev/null)
	fi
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
