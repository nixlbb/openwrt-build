#!/bin/sh

DIR="$(cd "$(dirname "$0")" && pwd)"
MY_PATH=$DIR/nftables.sh
UTILS_PATH=$DIR/utils.sh
NFTABLE_NAME="inet networkdiversion"
NFTSET_LOCAL="nd_local"
NFTSET_DIRECT="nd_direct"
NFTSET_VPS="nd_vps"
NFTSET_WAN="nd_wan"

NFTSET_LOCAL6="nd_local6"
NFTSET_DIRECT6="nd_direct6"
NFTSET_VPS6="nd_vps6"
NFTSET_WAN6="nd_wan6"

# Keep the 0x00ff0000 field clear to avoid Tailscale connmark restoration.
FWMARK="0x50005732"

FWI=$(uci -q get firewall.networkdiversion.path 2>/dev/null)
FAKE_IP="198.18.0.0/15"
FAKE_IP_6="2001:2::/48"

factor() {
	local ports="$1"
	if [ -z "$1" ] || [ -z "$2" ] || [ "$ports" = "1:65535" ]; then
		echo ""
	# acl mac address
	elif echo "$1" | grep -qE '([A-Fa-f0-9]{2}:){5}[A-Fa-f0-9]{2}'; then
		echo "$2 {$1}"
	else
		ports=$(echo "$ports" | tr -d ' ' | sed 's/:/-/g' | tr ',' '\n' | awk '!a[$0]++' | grep -v '^$')
		[ -z "$ports" ] && { echo ""; return; }
		if echo "$ports" | grep -q '^1-65535$'; then
			echo ""
			return
		fi
		local port
		local port_list=""
		for port in $ports; do
			port_list="${port_list},$port"
		done
		port_list="${port_list#,}"
		echo "$2 {$port_list}"
	fi
}

insert_rule_before() {
	[ $# -ge 4 ] || {
		return 1
	}
	local table_name="${1}"; shift
	local chain_name="${1}"; shift
	local keyword="${1}"; shift
	local rule="${1}"; shift
	local default_index="${1}"; shift
	default_index=${default_index:-0}
	local _index=$(nft -a list chain $table_name $chain_name 2>/dev/null | grep "$keyword" | awk -F '# handle ' '{print$2}' | head -n 1 | awk '{print $1}')
	if [ -z "${_index}" ] && [ "${default_index}" = "0" ]; then
		nft "add rule $table_name $chain_name $rule"
	else
		if [ -z "${_index}" ]; then
			_index=${default_index}
		fi
		nft "insert rule $table_name $chain_name position $_index $rule"
	fi
}

insert_rule_after() {
	[ $# -ge 4 ] || {
		return 1
	}
	local table_name="${1}"; shift
	local chain_name="${1}"; shift
	local keyword="${1}"; shift
	local rule="${1}"; shift
	local default_index="${1}"; shift
	default_index=${default_index:-0}
	local _index=$(nft -a list chain $table_name $chain_name 2>/dev/null | grep "$keyword" | awk -F '# handle ' '{print$2}' | head -n 1 | awk '{print $1}')
	if [ -z "${_index}" ] && [ "${default_index}" = "0" ]; then
		nft "add rule $table_name $chain_name $rule"
	else
		if [ -n "${_index}" ]; then
			_index=$((_index + 1))
		else
			_index=${default_index}
		fi
		nft "insert rule $table_name $chain_name position $_index $rule"
	fi
}

RULE_LAST_INDEX() {
	[ $# -ge 3 ] || {
		log_i18n 1 "Incorrect index listing method (%s), execution terminated!" "nftables"
		return 1
	}
	local table_name="${1}"; shift
	local chain_name="${1}"; shift
	local keyword="${1}"; shift
	local default="${1:-0}"; shift
	local _index=$(nft -a list chain $table_name $chain_name 2>/dev/null | grep "$keyword" | awk -F '# handle ' '{print$2}' | head -n 1 | awk '{print $1}')
	echo "${_index:-${default}}"
}

REDIRECT() {
	local s="counter redirect"
	[ -n "$1" ] && {
		local s="$s to :$1"
		[ "$2" = "TPROXY" ] && {
			s="counter meta mark ${FWMARK} tproxy to :$1"
		}
		[ "$2" = "TPROXY4" ] && {
			s="counter meta mark ${FWMARK} tproxy ip to :$1"
		}
		[ "$2" = "TPROXY6" ] && {
			s="counter meta mark ${FWMARK} tproxy ip6 to :$1"
		}

	}
	echo $s
}

gen_nft_tables() {
	if ! nft list table "$NFTABLE_NAME" >/dev/null 2>&1; then
		nft -f - <<-EOF
		table $NFTABLE_NAME {
			chain dstnat {
				type nat hook prerouting priority dstnat - 1; policy accept;
			}
			chain mangle_prerouting {
				type filter hook prerouting priority mangle - 1; policy accept;
			}
			chain mangle_output {
				type route hook output priority mangle - 1; policy accept;
			}
			chain nat_output {
				type nat hook output priority -1; policy accept;
			}
		}
		EOF
	fi
}

# Avoid terminal stdin or open-ended pipes to prevent hanging.
insert_nftset() {
	local nftset_name="${1}"; shift
	[ -n "$nftset_name" ] || return 0

	awk -v n="$nftset_name" -v t="$NFTABLE_NAME" '
		BEGIN {
			RS = "[ \t\n\r]+"
			ORS = ""
		}
		$0 != "" {
			if (!first) {
				printf "add element %s %s { \n", t, n
				first = 1
			} else {
				print ",\n"
			}
			printf " %s", $0
		}
		END {
			if (first) {
				print "\n }\n"
			}
		}' | nft -f -
}

gen_nftset() {
	local nftset_name="${1}"; shift
	local ip_type="${1}"; shift
	#  0 - don't set default timeout
	local timeout_argument_set="${1}"; shift
	#  0 - don't let element timeout(365 days) when set's timeout parameters be seted
	# -1 - follow the set's timeout parameters
	local timeout_argument_element="${1}"; shift
	local gc_interval_time="1h"

	if ! nft list set $NFTABLE_NAME $nftset_name >/dev/null 2>&1; then
		if [ "$timeout_argument_set" = "0" ]; then
			nft "add set $NFTABLE_NAME $nftset_name { type $ip_type; flags interval, timeout; auto-merge; }"
		else
			nft "add set $NFTABLE_NAME $nftset_name { type $ip_type; flags interval, timeout; timeout $timeout_argument_set; gc-interval $gc_interval_time; auto-merge; }"
		fi
	fi
}

gen_shunt_list() {
	local node=${1}
	local shunt_list4_var_name=${2}
	local shunt_list6_var_name=${3}
	[ -z "$node" ] && return 0
	unset ${shunt_list4_var_name}
	unset ${shunt_list6_var_name}
	local _SHUNT_LIST4 _SHUNT_LIST6
	local USE_SHUNT_NODE=0
	NODE_PROTOCOL=$(config_n_get $node protocol)
	[ "$NODE_PROTOCOL" = "_shunt" ] && USE_SHUNT_NODE=1
	[ "$USE_SHUNT_NODE" = "1" ] && {
		local enable_geoview_ip=$(config_n_get $node enable_geoview_ip 0)
		[ -z "$(first_type geoview)" ] && enable_geoview_ip=0
		local preloading=0
		preloading=$enable_geoview_ip
		[ "${preloading}" = "1" ] && {
			local default_node=$(config_n_get ${node} default_node _direct)
			local default_outbound="redirect"
			[ "$default_node" = "_direct" ] && default_outbound="direct"
			local shunt_ids=$(uci show $CONFIG | grep "=shunt_rules" | awk -F '.' '{print $2}' | awk -F '=' '{print $1}')
			local shunt_group=$(config_n_get $node shunt_group)
			for shunt_id in $shunt_ids; do
				local rule_group="$(config_n_get ${shunt_id} group)"
				if [ -n "${shunt_group}" ]; then
					local matched_group=0
					local old_ifs="$IFS"
					IFS=','
					for g in $shunt_group; do
						g="$(echo "$g" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
						[ "$g" = "$rule_group" ] && matched_group=1 && break
					done
					IFS="$old_ifs"
					[ "$matched_group" = "0" ] && continue
				fi
				local shunt_node=$(config_n_get ${node} "${shunt_id}")
				[ -n "$shunt_node" ] && {
					local nftset_v4="nd_${node}_${shunt_id}"
					local nftset_v6="nd_${node}_${shunt_id}6"
					gen_nftset $nftset_v4 ipv4_addr 0 0
					gen_nftset $nftset_v6 ipv6_addr 0 0
					local outbound="redirect"
					[ "$shunt_node" = "_direct" ] && outbound="direct"
					[ "$shunt_node" = "_default" ] && outbound="${default_outbound}"
					if [ "$outbound" = "direct" ]; then
						_SHUNT_DIRECT4="${_SHUNT_DIRECT4} ${nftset_v4}:${outbound}"
						_SHUNT_DIRECT6="${_SHUNT_DIRECT6} ${nftset_v6}:${outbound}"
					else
						_SHUNT_PROXY4="${_SHUNT_PROXY4} ${nftset_v4}:${outbound}"
						_SHUNT_PROXY6="${_SHUNT_PROXY6} ${nftset_v6}:${outbound}"
					fi
					config_n_get $shunt_id ip_list | sed 's/#.*//' | grep -E "(\.((2(5[0-5]|[0-4][0-9]))|[0-1]?[0-9]{1,2})){3}" | insert_nftset $nftset_v4
					config_n_get $shunt_id ip_list | sed 's/#.*//' | grep -E "([A-Fa-f0-9]{1,4}::?){1,7}[A-Fa-f0-9]{1,4}" | insert_nftset $nftset_v6
					[ "${enable_geoview_ip}" = "1" ] && {
						local _geoip_code=$(config_n_get $shunt_id ip_list | tr -s "\r\n" "\n" | sed -e "/^$/d" | grep -E "^geoip:" | grep -v "^geoip:private" | sed -E 's/^geoip:(.*)/\1/' | sed ':a;N;$!ba;s/\n/,/g')
						[ -n "$_geoip_code" ] && {
							get_geoip $_geoip_code ipv4 | grep -E "(\.((2(5[0-5]|[0-4][0-9]))|[0-1]?[0-9]{1,2})){3}" | insert_nftset $nftset_v4
							[ "$PROXY_IPV6" = "1" ] && get_geoip $_geoip_code ipv6 | grep -E "([A-Fa-f0-9]{1,4}::?){1,7}[A-Fa-f0-9]{1,4}" | insert_nftset $nftset_v6
							#log 3 "$(i18n "parse the traffic splitting rules[%s]-[geoip:%s] add to %s to complete." "${shunt_id}" "${_geoip_code}" "NFTSET[${nftset_v4},${nftset_v6}]")"
						}
					}
				}
			done
		}
		_SHUNT_LIST4="${_SHUNT_PROXY4}${_SHUNT_DIRECT4}"
		_SHUNT_LIST6="${_SHUNT_PROXY6}${_SHUNT_DIRECT6}"
		# Append domain-resolved direct ipsets after explicit proxy IP rules so direct domains bypass Xray into PPE
		local direct_nftset4=$(get_cache_var "node_${node}_direct_nftset4")
		[ -n "${direct_nftset4}" ] && {
			gen_nftset $direct_nftset4 ipv4_addr 0 0
			_SHUNT_LIST4="${_SHUNT_LIST4} ${direct_nftset4}:direct_domain"
		}
		local direct_nftset6=$(get_cache_var "node_${node}_direct_nftset6")
		[ -n "${direct_nftset6}" ] && {
			gen_nftset $direct_nftset6 ipv6_addr 0 0
			_SHUNT_LIST6="${_SHUNT_LIST6} ${direct_nftset6}:direct_domain"
		}
	}
	case "${shunt_list4_var_name}" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) ;; *) [ -n "${_SHUNT_LIST4}" ] && eval "${shunt_list4_var_name}='$(printf '%s' "${_SHUNT_LIST4}" | sed "s/'/'\\\\''/g")'" ;; esac
	case "${shunt_list6_var_name}" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) ;; *) [ -n "${_SHUNT_LIST6}" ] && eval "${shunt_list6_var_name}='$(printf '%s' "${_SHUNT_LIST6}" | sed "s/'/'\\\\''/g")'" ;; esac
	set_cache_var "node_${node}_gen_shunt_list" "1"
}

add_shunt_t_rule() {
	local shunt_args=${1}
	local t_args=${2}
	local t_jump_args=${3}
	local t_comment=${4}
	[ -n "${shunt_args}" ] && {
		[ -n "${t_comment}" ] && t_comment="comment \"$t_comment\""
		for j in ${shunt_args}; do
			local _set_name=$(echo ${j} | awk -F ':' '{print $1}')
			local _outbound=$(echo ${j} | awk -F ':' '{print $2}')
			[ -n "${_set_name}" ] && [ -n "${_outbound}" ] && {
				local _t_arg="${t_jump_args}"
				case "${_outbound}" in
					direct|direct_domain) _t_arg="counter return" ;;
				esac
				${t_args} @${_set_name} ${_t_arg} ${t_comment}
			}
		done
	}
}

load_acl() {
	log_i18n 1 "Access Control:"
	acl_node
	for sid in $(jsonfilter -s "${ACL_JSON}" -e '$.acl[*].flag'); do
		unset no_tcp_local_proxy no_udp_local_proxy no_tcp_proxy no_udp_proxy
		if [ -s "${TMP_ACL_PATH}/${sid}/var" ]; then
			local _ltok _lk _lv _lqv
			while IFS= read -r _ltok || [ -n "$_ltok" ]; do
				case "$_ltok" in
					*=*)
						_lk="${_ltok%%=*}"
						_lv="${_ltok#*=}"
						case "$_lk" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) continue ;; esac
						case "$_lv" in \"*\") _lv="${_lv#\"}"; _lv="${_lv%\"}" ;; \'*\') _lv="${_lv#\'}"; _lv="${_lv%\'}" ;; esac
						_lqv="$(printf '%s' "$_lv" | sed "s/'/'\\\\''/g")"
						eval "${_lk}='${_lqv}'"
						;;
				esac
			done < "${TMP_ACL_PATH}/${sid}/var"
		fi

		[ -z "$(get_cache_var "node_${node}_gen_shunt_list")" ] && [ -n "${node}" ] && gen_shunt_list "${node}" shunt_list4 shunt_list6
		[ -n "${use}" ] && local dns_redirect_port=$(get_cache_var "ACL_${use}_dns_port")

		[ "${local_proxy}" = "1" ] && {
			msg="$(i18n "[Local],")"
			[ -n "$tcp_no_redir_ports" ] && [ "$tcp_no_redir_ports" != "disable" ] && [ "$tcp_no_redir_ports" != "none" ] && {
				nft "add rule $NFTABLE_NAME $nft_output_chain ip protocol tcp $(factor $tcp_no_redir_ports "tcp dport") counter return"
				nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp $(factor $tcp_no_redir_ports "tcp dport") counter return"
				if ! has_1_65535 "$tcp_no_redir_ports"; then
					log 2 "${msg}$(i18n "not proxy %s port [%s]" "TCP" "${tcp_no_redir_ports}")"
				else
					no_tcp_local_proxy="1"
					log 2 "${msg}$(i18n "not proxy all %s" "TCP")"
				fi
			}
			[ -n "$udp_no_redir_ports" ] && [ "$udp_no_redir_ports" != "disable" ] && [ "$udp_no_redir_ports" != "none" ] && {
				nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol udp $(factor $udp_no_redir_ports "udp dport") counter return"
				nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp $(factor $udp_no_redir_ports "udp dport") counter return"
				if ! has_1_65535 "$udp_no_redir_ports"; then
					log 2 "${msg}$(i18n "not proxy %s port [%s]" "UDP" "${udp_no_redir_ports}")"
				else
					no_udp_local_proxy="1"
					log 2 "${msg}$(i18n "not proxy all %s" "UDP")"
				fi
			}

			local comment_l="$(i18n "Local")"

			if [ -n "$node" ] && ([ -z "$no_tcp_local_proxy" ] || [ -z "$no_udp_local_proxy" ]); then
				[ "$(config_n_get @global[0] dns_redirect "1")" = "1" ] && [ -n "$dns_redirect_port" ] && {
					#nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol udp udp dport 53 counter accept"
					#nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol tcp tcp dport 53 counter accept"
					#nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp udp dport 53 counter accept"
					#nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp tcp dport 53 counter accept"
					nft "add rule $NFTABLE_NAME nat_output oif lo meta l4proto udp udp dport 53 counter redirect to :$dns_redirect_port comment \"ND_DNS\""
					nft "add rule $NFTABLE_NAME nat_output oif lo meta l4proto tcp tcp dport 53 counter redirect to :$dns_redirect_port comment \"ND_DNS\""
					log 2 "${msg}$(i18n "DNS will be redirected to the dedicated DNS server [%s]." "${dns_redirect_port}")"
				}
			fi

			# Loading local router proxy TCP
			if [ -n "$node" ] && [ -z "$no_tcp_local_proxy" ]; then
				[ "$accept_icmp" = "1" ] && {
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ip daddr $FAKE_IP counter redirect"
					add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ip daddr" "counter redirect"
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp counter redirect"
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp counter return"
				}

				[ "$accept_icmpv6" = "1" ] && [ "$PROXY_IPV6" = "1" ] && {
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ip6 daddr $FAKE_IP_6 counter redirect"
					add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ip6 daddr" "counter redirect"
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 counter redirect"
					nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 counter return"
				}

				msg2="${msg}$(i18n "Use the %s node [%s]" "TCP" "${node_remarks}")"
				if [ -n "${is_tproxy}" ]; then
					msg2="${msg2}(TPROXY:${redir_port})"
					nft_chain="ND_OUTPUT_MANGLE"
					nft_j="counter jump ND_RULE"
				else
					msg2="${msg2}(REDIRECT:${redir_port})"
					nft_chain="ND_OUTPUT_NAT"
					nft_j="$(REDIRECT $redir_port)"
				fi

				[ -d "${TMP_IFACE_PATH}" ] && {
					for iface in $(ls ${TMP_IFACE_PATH}); do
						nft "add rule $NFTABLE_NAME $nft_output_chain ip protocol tcp oif $iface counter return"
						nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp oif $iface counter return"
					done
				}

				nft "add rule $NFTABLE_NAME $nft_chain ip protocol tcp ip daddr $FAKE_IP ${nft_j}"
				add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME $nft_chain ip protocol tcp $(factor $tcp_redir_ports "tcp dport") ip daddr" "${nft_j}"
				nft "add rule $NFTABLE_NAME $nft_chain ip protocol tcp $(factor $tcp_redir_ports "tcp dport") ${nft_j}"
				[ -z "${is_tproxy}" ] && nft "add rule $NFTABLE_NAME nat_output ip daddr != @$NFTSET_DIRECT ip protocol tcp counter jump ND_OUTPUT_NAT"
				[ -n "${is_tproxy}" ] && {
					nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol tcp iif lo $(REDIRECT $redir_port TPROXY4) comment \"${comment_l}\""
					nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol tcp iif lo counter return comment \"${comment_l}\""
					nft "add rule $NFTABLE_NAME mangle_output ip daddr != @$NFTSET_DIRECT ip protocol tcp counter jump ND_OUTPUT_MANGLE comment \"ND_OUTPUT_MANGLE\""
				}

				[ "$PROXY_IPV6" = "1" ] && {
					nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp ip6 daddr $FAKE_IP_6 jump ND_RULE"
					add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp $(factor $tcp_redir_ports "tcp dport") ip6 daddr" "counter jump ND_RULE"
					nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto tcp $(factor $tcp_redir_ports "tcp dport") counter jump ND_RULE"
					nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp iif lo $(REDIRECT $redir_port TPROXY6) comment \"${comment_l}\""
					nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp iif lo counter return comment \"${comment_l}\""
				}
				log 2 "${msg2}"
			fi

			# Loading local router proxy UDP
			if [ -n "$node" ] && [ -z "$no_udp_local_proxy" ]; then
				msg2="${msg}$(i18n "Use the %s node [%s]" "UDP" "${node_remarks}")(TPROXY:${redir_port})"
				[ -d "${TMP_IFACE_PATH}" ] && {
					for iface in $(ls ${TMP_IFACE_PATH}); do
						nft "add rule $NFTABLE_NAME $nft_output_chain ip protocol udp oif $iface counter return"
						nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp oif $iface counter return"
					done
				}

				nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol udp ip daddr $FAKE_IP counter jump ND_RULE"
				add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol udp $(factor $udp_redir_ports "udp dport") ip daddr" "counter jump ND_RULE"
				nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol udp $(factor $udp_redir_ports "udp dport") counter jump ND_RULE"
				nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp iif lo $(REDIRECT $redir_port TPROXY4) comment \"${comment_l}\""
				nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp iif lo counter return comment \"${comment_l}\""
				nft "add rule $NFTABLE_NAME mangle_output ip daddr != @$NFTSET_DIRECT ip protocol udp counter jump ND_OUTPUT_MANGLE comment \"ND_OUTPUT_MANGLE\""

				[ "$PROXY_IPV6" = "1" ] && {
					nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp ip6 daddr $FAKE_IP_6 jump ND_RULE"
					add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp $(factor $udp_redir_ports "udp dport") ip6 daddr" "counter jump ND_RULE"
					nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto udp $(factor $udp_redir_ports "udp dport") counter jump ND_RULE"
					nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp iif lo $(REDIRECT $redir_port TPROXY6) comment \"${comment_l}\""
					nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp iif lo counter return comment \"${comment_l}\""
				}

				log 2 "${msg2}"
			fi

			nft "add rule $NFTABLE_NAME mangle_output oif lo counter return comment \"ND_OUTPUT_MANGLE\""
			nft "add rule $NFTABLE_NAME mangle_output meta mark ${FWMARK} counter return comment \"ND_OUTPUT_MANGLE\""

			unset msg msg2 comment_l
		}
		[ "${client_proxy}" = "1" ] && {
			msg1="$(i18n "[%s]," "${remarks}")"
			for i in $(cat ${TMP_ACL_PATH}/${sid}/source_list); do
				unset no_tcp_proxy no_udp_proxy
				local _ipt_source _ipv4 _ipv6
				local msg
				if [ -n "${interface}" ]; then
					local gateway device
					network_get_gateway gateway "${interface}"
					network_get_device device "${interface}"
					# network_get_device returns empty for non-UP interfaces (e.g. auto='0').
					# Try ubus directly, then check if the name is a kernel device.
					[ -z "${device}" ] && device=$(ubus call "network.interface.${interface}" status 2>/dev/null | jsonfilter -e '@.device' 2>/dev/null)
					[ -z "${device}" ] && [ -d "/sys/class/net/${interface}" ] && device="${interface}"
					[ -z "${device}" ] && device="${interface}"
					_ipt_source="iifname ${device} "
					msg=$(i18n "Source iface [%s]," "${device}")
				else
					msg=$(i18n "Source iface [%s]," $(i18n "All"))
				fi
				if [ -n "$(echo ${i} | grep '^ip6range:')" ]; then
					_iprange=$(echo ${i} | sed 's#ip6range:##g')
					_ipt_source=$(factor ${_iprange} "${_ipt_source}ip6 saddr")
					msg="${msg}$(i18n "IP range [%s]," "${_iprange}")"
					_ipv6="1"
					unset _iprange
				elif [ -n "$(echo ${i} | grep '^iprange:')" ]; then
					_iprange=$(echo ${i} | sed 's#iprange:##g')
					_ipt_source=$(factor ${_iprange} "${_ipt_source}ip saddr")
					msg="${msg}$(i18n "IP range [%s]," "${_iprange}")"
					_ipv4="1"
					unset _iprange
				elif [ -n "$(echo ${i} | grep '^ipset:')" ]; then
					_ipset=$(echo ${i} | sed 's#ipset:##g')
					_ipt_source="${_ipt_source}ip saddr @${_ipset}"
					_ipv4="1"
					msg="${msg}Nftset$(i18n "[%s]," "${_ipset}")"
					unset _ipset
				elif [ -n "$(echo ${i} | grep '^ip6:')" ]; then
					_ip=$(echo ${i} | sed 's#ip6:##g')
					_ipt_source=$(factor ${_ip} "${_ipt_source}ip6 saddr")
					msg="${msg}IP$(i18n "[%s]," "${_ip}")"
					_ipv6="1"
					unset _ip
				elif [ -n "$(echo ${i} | grep '^ip:')" ]; then
					_ip=$(echo ${i} | sed 's#ip:##g')
					_ipt_source=$(factor ${_ip} "${_ipt_source}ip saddr")
					msg="${msg}IP$(i18n "[%s]," "${_ip}")"
					_ipv4="1"
					unset _ip
				elif [ -n "$(echo ${i} | grep '^mac:')" ]; then
					_mac=$(echo ${i} | sed 's#mac:##g')
					_ipt_source=$(factor ${_mac} "${_ipt_source}ether saddr")
					msg="${msg}MAC$(i18n "[%s]," "${_mac}")"
					unset _mac
				elif [ -n "$(echo ${i} | grep '^any')" ]; then
					msg="${msg}$(i18n "All device,")"
				else
					continue
				fi
				msg="${msg1}${msg}"

				if [ -n "$node" ] && [ "$(config_n_get "$node" protocol)" = "_shunt" ] && [ "$(config_n_get "$node" default_node)" = "_direct" ]; then
					case "${shunt_list4} ${shunt_list6}" in
						*:redirect*) ;;
						*)
							no_tcp_proxy="1"
							no_udp_proxy="1"
							log 2 "${msg}全局直连分流模式，跳过 TPROXY 以启用 PPE 硬件加速"
							;;
					esac
				fi

				[ -n "$tcp_no_redir_ports" ] && [ "$tcp_no_redir_ports" != "disable" ] && [ "$tcp_no_redir_ports" != "none" ] && {
					if ! has_1_65535 "$tcp_no_redir_ports"; then
						[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME $nft_prerouting_chain ${_ipt_source} ip protocol tcp $(factor $tcp_no_redir_ports "tcp dport") counter return comment \"$remarks\""
						[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 ${_ipt_source} meta l4proto tcp $(factor $tcp_no_redir_ports "tcp dport") counter return comment \"$remarks\""
						log 2 "${msg}$(i18n "not proxy %s port [%s]" "TCP" "${tcp_no_redir_ports}")"
					else
						# It will return when it ends, so no extra rules are needed.
						no_tcp_proxy="1"
						log 2 "${msg}$(i18n "not proxy all %s" "TCP")"
					fi
				}

				[ -n "$udp_no_redir_ports" ] && [ "$udp_no_redir_ports" != "disable" ] && [ "$udp_no_redir_ports" != "none" ] && {
					if ! has_1_65535 "$udp_no_redir_ports"; then
						[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} $(factor $udp_no_redir_ports "udp dport") counter return comment \"$remarks\""
						[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} $(factor $udp_no_redir_ports "udp dport") counter return comment \"$remarks\"" 2>/dev/null
						log 2 "${msg}$(i18n "not proxy %s port [%s]" "UDP" "${udp_no_redir_ports}")"
					else
						# It will return when it ends, so no extra rules are needed.
						no_udp_proxy="1"
						log 2 "${msg}$(i18n "not proxy all %s" "UDP")"
					fi
				}

				if [ "$(config_n_get @global[0] dns_redirect "1")" = "1" ] && ([ -z "$no_tcp_proxy" ] || [ -z "$no_udp_proxy" ]) && [ -n "$dns_redirect_port" ]; then
					[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} udp dport 53 counter accept"
					[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol tcp ${_ipt_source} tcp dport 53 counter accept"
					[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} udp dport 53 counter accept" 2>/dev/null
					[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} tcp dport 53 counter accept" 2>/dev/null
					nft "add rule $NFTABLE_NAME ND_DNS meta l4proto udp ${_ipt_source} udp dport 53 counter redirect to :$dns_redirect_port comment \"$remarks\""
					nft "add rule $NFTABLE_NAME ND_DNS meta l4proto tcp ${_ipt_source} tcp dport 53 counter redirect to :$dns_redirect_port comment \"$remarks\""
					log 2 "${msg}$(i18n "DNS will be redirected to the dedicated DNS server [%s]." "${dns_redirect_port}")"
				else
					nft "add rule $NFTABLE_NAME ND_DNS meta l4proto udp ${_ipt_source} udp dport 53 counter return comment \"$remarks\"" 2>/dev/null
					nft "add rule $NFTABLE_NAME ND_DNS meta l4proto tcp ${_ipt_source} tcp dport 53 counter return comment \"$remarks\"" 2>/dev/null
				fi

				[ -z "$no_tcp_proxy" ] && [ -n "$redir_port" ] && {
					msg2="${msg}$(i18n "Use the %s node [%s]" "TCP" "${node_remarks}")"
					if [ -n "${is_tproxy}" ]; then
						msg2="${msg2}(TPROXY:${redir_port})"
						nft_chain="ND_MANGLE"
						nft_j="counter jump ND_RULE"
					else
						msg2="${msg2}(REDIRECT:${redir_port})"
						nft_chain="ND_NAT"
						nft_j="$(REDIRECT $redir_port)"
					fi

					[ "$accept_icmp" = "1" ] && [ "$_ipv6" != "1" ] && {
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ${_ipt_source} ip daddr $FAKE_IP $(REDIRECT) comment \"$remarks\""
						add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ${_ipt_source} ip daddr" "$(REDIRECT)" "$remarks"
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ${_ipt_source} $(REDIRECT) comment \"$remarks\""
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip protocol icmp ${_ipt_source} return comment \"$remarks\""
					}

					[ "$accept_icmpv6" = "1" ] && [ "$PROXY_IPV6" = "1" ] && [ "$_ipv4" != "1" ] && {
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ${_ipt_source} ip6 daddr $FAKE_IP_6 $(REDIRECT) comment \"$remarks\"" 2>/dev/null
						add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ${_ipt_source} ip6 daddr" "$(REDIRECT)" "$remarks" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ${_ipt_source} $(REDIRECT) comment \"$remarks\"" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT meta l4proto icmpv6 ${_ipt_source} return comment \"$remarks\"" 2>/dev/null
					}

					[ "$_ipv6" != "1" ] && {
						nft "add rule $NFTABLE_NAME $nft_chain ip protocol tcp ${_ipt_source} ip daddr $FAKE_IP ${nft_j} comment \"$remarks\""
						add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME $nft_chain ip protocol tcp ${_ipt_source} $(factor $tcp_redir_ports "tcp dport") ip daddr" "${nft_j}" "$remarks"
						nft "add rule $NFTABLE_NAME $nft_chain ip protocol tcp ${_ipt_source} $(factor $tcp_redir_ports "tcp dport") ${nft_j} comment \"$remarks\""
						[ -n "${is_tproxy}" ] && nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol tcp ${_ipt_source} $(REDIRECT $redir_port TPROXY4) comment \"$remarks\""
					}

					[ "$PROXY_IPV6" = "1" ] && [ "$_ipv4" != "1" ] &&  {
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} ip6 daddr $FAKE_IP_6 counter jump ND_RULE comment \"$remarks\""
						add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} $(factor $tcp_redir_ports "tcp dport") ip6 daddr" "counter jump ND_RULE" "$remarks" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} $(factor $tcp_redir_ports "tcp dport") counter jump ND_RULE comment \"$remarks\"" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} $(REDIRECT $redir_port TPROXY6) comment \"$remarks\"" 2>/dev/null
					}
					log 2 "${msg2}"
				}
				[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME $nft_prerouting_chain ip protocol tcp ${_ipt_source} counter return comment \"$remarks\""
				[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto tcp ${_ipt_source} counter return comment \"$remarks\"" 2>/dev/null

				[ -z "$no_udp_proxy" ] && [ -n "$redir_port" ] && {
					msg2="${msg}$(i18n "Use the %s node [%s]" "UDP" "${node_remarks}")(TPROXY:${redir_port})"

					[ "$_ipv6" != "1" ] && {
						nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} ip daddr $FAKE_IP counter jump ND_RULE comment \"$remarks\""
						add_shunt_t_rule "${shunt_list4}" "nft add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} $(factor $udp_redir_ports "udp dport") ip daddr" "counter jump ND_RULE" "$remarks"
						nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} $(factor $udp_redir_ports "udp dport") counter jump ND_RULE comment \"$remarks\""
						nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} $(REDIRECT $redir_port TPROXY4) comment \"$remarks\""
					}

					[ "$PROXY_IPV6" = "1" ] && [ "$_ipv4" != "1" ] && {
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} ip6 daddr $FAKE_IP_6 counter jump ND_RULE comment \"$remarks\""
						add_shunt_t_rule "${shunt_list6}" "nft add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} $(factor $udp_redir_ports "udp dport") ip6 daddr" "counter jump ND_RULE" "$remarks" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} $(factor $udp_redir_ports "udp dport") counter jump ND_RULE comment \"$remarks\"" 2>/dev/null
						nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} $(REDIRECT $redir_port TPROXY6) comment \"$remarks\"" 2>/dev/null
					}
					log 2 "${msg2}"
				}
				[ "$_ipv6" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE ip protocol udp ${_ipt_source} counter return comment \"$remarks\""
				[ "$_ipv4" != "1" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 meta l4proto udp ${_ipt_source} counter return comment \"$remarks\"" 2>/dev/null
				unset nft_chain nft_j _ipt_source msg msg2 _ipv4 _ipv6 no_tcp_proxy no_udp_proxy
			done
			unset msg1
		}
		unset dns_redirect_port
		unset $(cat "${TMP_ACL_PATH}/${sid}/var" | awk -F '=' '{print $1}' | tr "\n" " ")
	done
}


filter_vps_addr() {
	for server_host in "$@"; do
		get_host_ip "ipv4" ${server_host}
	done | insert_nftset $NFTSET_VPS

	for server_host in "$@"; do
		get_host_ip "ipv6" ${server_host}
	done | insert_nftset $NFTSET_VPS6
}

filter_vpsip() {
	local ipv4_addrs=$(uci show $CONFIG | grep -E "(.address=|.download_address=)" | cut -d "'" -f 2 | grep -E "([0-9]{1,3}[\.]){3}[0-9]{1,3}" | grep -v "^127\.0\.0\.1$")
	[ -n "$ipv4_addrs" ] && {
		echo "$ipv4_addrs" | insert_nftset $NFTSET_VPS
		log_i18n 1 "Add all %s nodes to %s[%s] direct connection complete." "IPv4" "nftset" "${NFTSET_VPS}"
	}
	local ipv6_addrs=$(uci show $CONFIG | grep -E "(.address=|.download_address=)" | cut -d "'" -f 2 | grep -E "([A-Fa-f0-9]{1,4}::?){1,7}[A-Fa-f0-9]{1,4}" | grep -v "^::1$")
	[ -n "$ipv6_addrs" ] && {
		echo "$ipv6_addrs" | insert_nftset $NFTSET_VPS6
		log_i18n 1 "Add all %s nodes to %s[%s] direct connection complete." "IPv6" "nftset" "${NFTSET_VPS6}"
	}
}

filter_server_port() {
	local address=${1}
	local port=${2}
	local stream=$(echo ${3} | tr 'A-Z' 'a-z')
	[ -n "$address" ] && [ -n "$port" ] || return 0
	[ -n "$nft_output_chain" ] || local nft_output_chain="ND_OUTPUT_MANGLE"
	local _ip_type="ip"
	case "$address" in
		*:*) _ip_type="ip6" ;;
	esac
	if ! nft "list chain $NFTABLE_NAME $nft_output_chain" 2>/dev/null | grep -qF "${address}:${port}"; then
		nft "insert rule $NFTABLE_NAME $nft_output_chain meta l4proto $stream $_ip_type daddr $address $stream dport $port return comment \"${address}:${port}\"" 2>/dev/null
	fi
}

filter_node() {
	local node=${1}
	local stream=${2}
	[ -n "$node" ] || return 1
	local address=$(config_n_get $node address)
	local port=$(config_n_get $node port)
	[ -z "$address" ] || [ -z "$port" ] && return 1
	local resolved_v4="" resolved_v6=""
	case "$address" in
		*:*)
			filter_server_port "$address" "$port" "$stream"
			;;
		*[!0-9.]*)
			resolved_v4=$(get_host_ip "ipv4" "$address")
			resolved_v6=$(get_host_ip "ipv6" "$address")
			[ -n "$resolved_v4" ] && filter_server_port "$resolved_v4" "$port" "$stream"
			[ -n "$resolved_v6" ] && filter_server_port "$resolved_v6" "$port" "$stream"
			;;
		*)
			filter_server_port "$address" "$port" "$stream"
			;;
	esac
}

filter_direct_node_list() {
	[ ! -s "$TMP_PATH/direct_node_list" ] && return
	for _node_id in $(cat $TMP_PATH/direct_node_list | awk '!seen[$0]++'); do
		filter_node "$_node_id" TCP
		filter_node "$_node_id" UDP
		unset _node_id
	done
}

del_script_mwan3() {
	[ -s "/etc/init.d/mwan3" ] || return 0
	local tmp_m="/tmp/nd_mwan3.$$"
	if awk -v tag="${CONFIG}" 'index($0, tag) == 0 { print }' /etc/init.d/mwan3 > "$tmp_m" 2>/dev/null && [ -s "$tmp_m" ]; then
		chmod 0755 "$tmp_m" 2>/dev/null || true
		mv -f "$tmp_m" /etc/init.d/mwan3 2>/dev/null || rm -f "$tmp_m"
	else
		rm -f "$tmp_m"
	fi
}

add_script_mwan3() {
	[ -s "/etc/init.d/mwan3" ] || return 0
	[ -f "/etc/init.d/mwan3.nd.bak" ] || cp -p /etc/init.d/mwan3 /etc/init.d/mwan3.nd.bak 2>/dev/null || true
	del_script_mwan3
	grep -q 'start_service()' /etc/init.d/mwan3 || return 0
	grep -q 'stop_service()' /etc/init.d/mwan3 || return 0
	local tmp_m="/tmp/nd_mwan3_add.$$"
	if awk '
		/^start_service\(\)/ { in_start=1 }
		in_start && /^}/ { print "    /usr/share/networkdiversion/nftables.sh mwan3_start"; in_start=0 }
		{ print }
		/^stop_service\(\).*\{/ { print "    /usr/share/networkdiversion/nftables.sh mwan3_stop" }
	' /etc/init.d/mwan3 > "$tmp_m" 2>/dev/null && [ -s "$tmp_m" ] && sh -n "$tmp_m" 2>/dev/null; then
		chmod 0755 "$tmp_m" 2>/dev/null || true
		mv -f "$tmp_m" /etc/init.d/mwan3 2>/dev/null || rm -f "$tmp_m"
	else
		rm -f "$tmp_m"
	fi
}

mwan3_stop() {
	nft list chain ip mangle mwan3_hook >/dev/null 2>&1 || return 0
	local handles=$(nft -a list chain ip mangle mwan3_hook 2>/dev/null | grep "${FWMARK}" | awk -F '# handle ' '{print$2}')
	for handle in $handles; do
		nft delete rule ip mangle mwan3_hook handle ${handle} 2>/dev/null
	done
}

mwan3_start() {
	nft list chain ip mangle mwan3_hook >/dev/null 2>&1 || return 0
	mwan3_stop
	nft insert rule ip mangle mwan3_hook ct mark and 0xffffffff == ${FWMARK} counter return comment "ND_MWAN3" >/dev/null 2>&1 || \
		logger -t networkdiversion "mwan3: failed to add ${FWMARK} exemption rule to nft ip mangle/mwan3_hook"
}

update_wan_sets() {
	[ -z "$(command -v get_wan_ips)" ] && . "$UTILS_PATH"
	mkdir -p "$LOCK_PATH"

	(
		flock -x 9 || exit 1

		local WAN_IP=$(get_wan_ips ip4)
		[ -n "$WAN_IP" ] && {
			# nft flush set $NFTABLE_NAME $NFTSET_WAN
			echo "$WAN_IP" | insert_nftset $NFTSET_WAN
		}

		local WAN6_IP=$(get_wan_ips ip6)
		[ -n "${WAN6_IP}" ] && {
			# nft flush set $NFTABLE_NAME $NFTSET_WAN6
			echo "$WAN6_IP" | insert_nftset $NFTSET_WAN6
		}
	) 9>"${LOCK_PATH}/${CONFIG}_update_wan_sets.lock"
}

update_lan_sets() {
	[ -z "$(command -v get_lan_devices)" ] && . "$UTILS_PATH"
	mkdir -p "$LOCK_PATH"

	(
		flock -x 9 || exit 1

		local devices=$(get_lan_devices)
		[ -n "$devices" ] || exit 0
		get_lan_cidrs 4 $devices | insert_nftset "$NFTSET_DIRECT"
		get_lan_cidrs 6 $devices | insert_nftset "$NFTSET_DIRECT6"
	) 9>"${LOCK_PATH}/${CONFIG}_update_lan_sets.lock"
}

set_tproxy_sysctl() {
	# Disable IPv4 rp_filter for TPROXY compatibility.
	# Scope rp_filter / src_valid_mark relaxation to loopback and active LAN interfaces for TPROXY.
	sysctl -w net.ipv4.conf.all.rp_filter=0 >/dev/null 2>&1
	sysctl -w net.ipv4.conf.all.src_valid_mark=0 >/dev/null 2>&1
	local _if
	for _if in lo $(get_lan_devices 2>/dev/null); do
		[ -n "$_if" ] || continue
		[ -w "/proc/sys/net/ipv4/conf/${_if}/rp_filter" ] && echo 0 > "/proc/sys/net/ipv4/conf/${_if}/rp_filter" 2>/dev/null
		[ -w "/proc/sys/net/ipv4/conf/${_if}/src_valid_mark" ] && echo 0 > "/proc/sys/net/ipv4/conf/${_if}/src_valid_mark" 2>/dev/null
	done
}

add_firewall_rule() {
	log_i18n 0 "Starting to load %s firewall rules..." "nftables"
	gen_nft_tables
	add_script_mwan3
	mwan3_start
	set_tproxy_sysctl

	gen_nftset $NFTSET_LOCAL ipv4_addr 0 "-1"
	gen_nftset $NFTSET_DIRECT ipv4_addr 0 "-1"
	gen_nftset $NFTSET_VPS ipv4_addr 0 "-1"
	gen_nftset $NFTSET_WAN ipv4_addr 0 "-1"

	gen_nftset $NFTSET_LOCAL6 ipv6_addr 0 "-1"
	gen_nftset $NFTSET_DIRECT6 ipv6_addr 0 "-1"
	gen_nftset $NFTSET_VPS6 ipv6_addr 0 "-1"
	gen_nftset $NFTSET_WAN6 ipv6_addr 0 "-1"

	get_local_ips ip4 | insert_nftset $NFTSET_LOCAL
	get_local_ips ip6 | insert_nftset $NFTSET_LOCAL6

	for ip in $(cat /usr/share/networkdiversion/direct_ip | tr -s "\r\n" "\n" | grep -v "^#" | sed -e "/^$/d"); do
		case "$ip" in
			*::*)
				echo "$ip" | insert_nftset $NFTSET_DIRECT6
				;;
			geoip:*)
				local _geoip_code=$(echo $ip | awk -F ':' '{print $2}')
				get_geoip $_geoip_code ipv4 | grep -E "(\.((2(5[0-5]|[0-4][0-9]))|[0-1]?[0-9]{1,2})){3}" | insert_nftset $NFTSET_DIRECT
				get_geoip $_geoip_code ipv6 | grep -E "([A-Fa-f0-9]{1,4}::?){1,7}[A-Fa-f0-9]{1,4}" | insert_nftset $NFTSET_DIRECT6
				;;
			*)
				echo "$ip" | insert_nftset $NFTSET_DIRECT
				;;
		esac
	done

	update_lan_sets
	update_wan_sets

	# Filter all node IPs
	filter_vpsip </dev/null >/dev/null 2>&1 &
	# Prevent some conditions
	local _vps_addr="$(config_n_get $NODE address)"
	local _vps_dl_addr="$(config_n_get $NODE download_address)"
	[ -n "$_vps_addr" ] && filter_vps_addr "$_vps_addr" </dev/null >/dev/null 2>&1 &
	[ -n "$_vps_dl_addr" ] && filter_vps_addr "$_vps_dl_addr" </dev/null >/dev/null 2>&1 &
	if [ "$(config_n_get $NODE protocol)" = "_shunt" ]; then
		local _shunt_domains="$(uci show $CONFIG 2>/dev/null | grep -E "\.(address|download_address)=" | cut -d "'" -f 2 | grep -vE "^([0-9]{1,3}\.){3}[0-9]{1,3}$" | grep -v ":" | sort -u)"
		[ -n "$_shunt_domains" ] && filter_vps_addr $_shunt_domains </dev/null >/dev/null 2>&1 &
	fi

	accept_icmp=$(config_n_get @global_forwarding[0] accept_icmp 0)
	accept_icmpv6=$(config_n_get @global_forwarding[0] accept_icmpv6 0)
	block_webrtc=$(config_n_get @global_forwarding[0] block_webrtc 0)

	if [ "${TCP_PROXY_WAY}" = "redirect" ]; then
		unset is_tproxy
		nft_prerouting_chain="ND_NAT"
		nft_output_chain="ND_OUTPUT_NAT"
	elif [ "${TCP_PROXY_WAY}" = "tproxy" ]; then
		is_tproxy="TPROXY"
		nft_prerouting_chain="ND_MANGLE"
		nft_output_chain="ND_OUTPUT_MANGLE"
	fi

	local WAN_IFACE_CFG=$(config_n_get @global_forwarding[0] wan_iface "")
	local LAN_IFACE_CFG=$(config_n_get @global_forwarding[0] lan_iface "")
	local WAN_DEV=""
	local LAN_DEV=""
	local LAN_IIF_MATCH=""
	local LAN_DNS_IIF=""
	[ -n "$WAN_IFACE_CFG" ] && {
		WAN_DEV=$(resolve_net_device "$WAN_IFACE_CFG")
		[ -n "$WAN_DEV" ] && log 2 "已绑定 WAN 出站接口：${WAN_IFACE_CFG}（设备：${WAN_DEV}）"
	}
	[ -n "$LAN_IFACE_CFG" ] && {
		LAN_DEV=$(resolve_net_device "$LAN_IFACE_CFG")
		[ -n "$LAN_DEV" ] && {
			LAN_IIF_MATCH="iifname { \"lo\", \"${LAN_DEV}\" } "
			LAN_DNS_IIF="iifname \"${LAN_DEV}\" "
			log 2 "已绑定 LAN 入站接口：${LAN_IFACE_CFG}（设备：${LAN_DEV}）"
		}
	}

	nft "add chain $NFTABLE_NAME ND_DNS"
	nft "flush chain $NFTABLE_NAME ND_DNS"
	local _h
	for _h in $(nft -a list chain $NFTABLE_NAME dstnat 2>/dev/null | awk '/jump ND_DNS/ {print $NF}'); do
		nft "delete rule $NFTABLE_NAME dstnat handle ${_h}" >/dev/null 2>&1 || true
	done
	if [ "$(config_n_get @global[0] dns_redirect "1")" = "1" ]; then
		nft "insert rule $NFTABLE_NAME dstnat ${LAN_DNS_IIF}ip saddr @${NFTSET_DIRECT} jump ND_DNS"
		nft "insert rule $NFTABLE_NAME dstnat ${LAN_DNS_IIF}ip6 saddr @${NFTSET_DIRECT6} jump ND_DNS"
	else
		log 2 "DNS 劫持已关闭，跳过 dstnat 53 端口重定向规则。"
	fi

	# for ipv4 ipv6 tproxy mark
	nft "add chain $NFTABLE_NAME ND_RULE"
	nft "flush chain $NFTABLE_NAME ND_RULE"
	nft "add rule $NFTABLE_NAME ND_RULE counter meta mark set ct mark"
	nft "add rule $NFTABLE_NAME ND_RULE meta mark ${FWMARK} counter return"
	nft "add rule $NFTABLE_NAME ND_RULE tcp flags & (fin|syn|rst|ack) == syn counter meta mark set ${FWMARK}"
	nft "add rule $NFTABLE_NAME ND_RULE meta l4proto udp ct state { new, related } counter meta mark set ${FWMARK}"
	nft "add rule $NFTABLE_NAME ND_RULE counter ct mark set mark"

	#ipv4 tproxy mode and udp
	nft "add chain $NFTABLE_NAME ND_MANGLE"
	nft "flush chain $NFTABLE_NAME ND_MANGLE"
	[ -n "$WAN_DEV" ] && nft "add rule $NFTABLE_NAME ND_MANGLE iifname \"${WAN_DEV}\" counter return"
	nft "add rule $NFTABLE_NAME ND_MANGLE ip daddr @$NFTSET_VPS counter return"
	nft "add rule $NFTABLE_NAME ND_MANGLE ct direction reply counter return"
	nft "add chain $NFTABLE_NAME ND_OUTPUT_MANGLE"
	nft "flush chain $NFTABLE_NAME ND_OUTPUT_MANGLE"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip daddr @$NFTSET_VPS counter return"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ct direction reply counter return"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE meta mark and 0xff == 0xff counter return"

	# Clean any stale ND_WEBRTC jump before re-inserting (prevents duplicate rules on reload)
	for _h in $(nft -a list chain $NFTABLE_NAME mangle_prerouting 2>/dev/null | awk '/ND_BLOCK_WEBRTC/ {print $NF}'); do
		nft "delete rule $NFTABLE_NAME mangle_prerouting handle ${_h}" >/dev/null 2>&1 || true
	done
	# Optional WebRTC STUN/TURN leak blocking (IPv4 + IPv6, LAN -> WAN original direction only)
	if [ "$block_webrtc" = "1" ]; then
		nft "add chain $NFTABLE_NAME ND_WEBRTC"
		nft "flush chain $NFTABLE_NAME ND_WEBRTC"
		[ -n "$WAN_DEV" ] && nft "add rule $NFTABLE_NAME ND_WEBRTC iifname \"${WAN_DEV}\" counter return"
		nft "add rule $NFTABLE_NAME ND_WEBRTC iif \"lo\" counter return"
		nft "add rule $NFTABLE_NAME ND_WEBRTC ct direction reply counter return"
		nft "add rule $NFTABLE_NAME ND_WEBRTC ip daddr @$NFTSET_LOCAL counter return"
		nft "add rule $NFTABLE_NAME ND_WEBRTC ip6 daddr @$NFTSET_LOCAL6 counter return"
		if [ -n "$LAN_DNS_IIF" ]; then
			nft "add rule $NFTABLE_NAME ND_WEBRTC meta l4proto { tcp, udp } th dport { 3478, 5349, 19302-19309 } counter drop comment \"ND_BLOCK_WEBRTC\""
			nft "insert rule $NFTABLE_NAME mangle_prerouting ${LAN_DNS_IIF}counter jump ND_WEBRTC comment \"ND_BLOCK_WEBRTC\""
		else
			# Unbound LAN / multi-WAN fallback: match dynamically discovered LAN devices via get_lan_devices()
			local _nd_lan_devs _nd_lan_set="" _nd_dev
			_nd_lan_devs="$(get_lan_devices 2>/dev/null || true)"
			for _nd_dev in $_nd_lan_devs; do
				[ -n "$_nd_lan_set" ] && _nd_lan_set="${_nd_lan_set}, "
				_nd_lan_set="${_nd_lan_set}\"${_nd_dev}\""
			done
			if [ -n "$_nd_lan_set" ]; then
				nft "add rule $NFTABLE_NAME ND_WEBRTC meta l4proto { tcp, udp } th dport { 3478, 5349, 19302-19309 } counter drop comment \"ND_BLOCK_WEBRTC\""
				nft "insert rule $NFTABLE_NAME mangle_prerouting iifname { ${_nd_lan_set} } counter jump ND_WEBRTC comment \"ND_BLOCK_WEBRTC\""
			else
				nft "add rule $NFTABLE_NAME ND_WEBRTC ip saddr @$NFTSET_DIRECT meta l4proto { tcp, udp } th dport { 3478, 5349, 19302-19309 } counter drop comment \"ND_BLOCK_WEBRTC\""
				nft "add rule $NFTABLE_NAME ND_WEBRTC ip6 saddr @$NFTSET_DIRECT6 meta l4proto { tcp, udp } th dport { 3478, 5349, 19302-19309 } counter drop comment \"ND_BLOCK_WEBRTC\""
				nft "insert rule $NFTABLE_NAME mangle_prerouting counter jump ND_WEBRTC comment \"ND_BLOCK_WEBRTC\""
			fi
		fi
		log 2 "已启用 WebRTC 屏蔽（拦截 LAN→WAN STUN/TURN 端口：3478、5349、19302-19309）。"
	fi

	# jump chains
	# Only TCP, UDP Invalid.
	nft "add rule $NFTABLE_NAME mangle_prerouting meta nfproto ipv4 meta l4proto tcp socket transparent 1 mark set ${FWMARK} counter accept comment ND_SOCKET"

	nft "add rule $NFTABLE_NAME mangle_prerouting ${LAN_IIF_MATCH}ip daddr != @$NFTSET_DIRECT ip protocol udp counter jump ND_MANGLE"
	[ -n "${is_tproxy}" ] && nft "add rule $NFTABLE_NAME mangle_prerouting ${LAN_IIF_MATCH}ip daddr != @$NFTSET_DIRECT ip protocol tcp counter jump ND_MANGLE"

	#ipv4 tcp redirect mode
	[ -z "${is_tproxy}" ] && {
		nft "add chain $NFTABLE_NAME ND_NAT"
		nft "flush chain $NFTABLE_NAME ND_NAT"
		nft "add rule $NFTABLE_NAME ND_NAT ip daddr @$NFTSET_VPS counter return"
		nft "add rule $NFTABLE_NAME dstnat ${LAN_IIF_MATCH}ip daddr != @$NFTSET_DIRECT ip protocol tcp counter jump ND_NAT"

		nft "add chain $NFTABLE_NAME ND_OUTPUT_NAT"
		nft "flush chain $NFTABLE_NAME ND_OUTPUT_NAT"
		nft "add rule $NFTABLE_NAME ND_OUTPUT_NAT ip daddr @$NFTSET_VPS counter return"
		nft "add rule $NFTABLE_NAME ND_OUTPUT_NAT meta mark and 0xff == 0xff counter return"
	}

	#icmp ipv6-icmp redirect
	if [ "$accept_icmp" = "1" ] || { [ "$accept_icmpv6" = "1" ] && [ "$PROXY_IPV6" = "1" ]; }; then
		nft "add chain $NFTABLE_NAME ND_ICMP_REDIRECT"
		nft "flush chain $NFTABLE_NAME ND_ICMP_REDIRECT"
		if [ "$accept_icmp" = "1" ]; then
			nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip daddr @$NFTSET_VPS counter return"
			nft "add rule $NFTABLE_NAME dstnat ${LAN_IIF_MATCH}ip daddr != @$NFTSET_DIRECT meta l4proto icmp counter jump ND_ICMP_REDIRECT"
			nft "add rule $NFTABLE_NAME nat_output ip daddr != @$NFTSET_DIRECT meta l4proto icmp counter jump ND_ICMP_REDIRECT"
		fi
		if [ "$accept_icmpv6" = "1" ] && [ "$PROXY_IPV6" = "1" ]; then
			nft "add rule $NFTABLE_NAME ND_ICMP_REDIRECT ip6 daddr @$NFTSET_VPS6 counter return"
			nft "add rule $NFTABLE_NAME dstnat ${LAN_IIF_MATCH}ip6 daddr != @$NFTSET_DIRECT6 meta l4proto icmpv6 counter jump ND_ICMP_REDIRECT"
			nft "add rule $NFTABLE_NAME nat_output ip6 daddr != @$NFTSET_DIRECT6 meta l4proto icmpv6 counter jump ND_ICMP_REDIRECT"
		fi
	fi

	#ipv4 wan_ip
	[ -z "${is_tproxy}" ] && nft "add rule $NFTABLE_NAME ND_NAT ip daddr @$NFTSET_WAN counter return comment \"WAN_IP_RETURN\""
	[ -z "${is_tproxy}" ] && nft "add rule $NFTABLE_NAME ND_OUTPUT_NAT ip daddr @$NFTSET_WAN counter return comment \"WAN_IP_RETURN\""
	nft "add rule $NFTABLE_NAME ND_MANGLE ip daddr @$NFTSET_WAN counter return comment \"WAN_IP_RETURN\""
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip daddr @$NFTSET_WAN counter return comment \"WAN_IP_RETURN\""

	ip rule del fwmark ${FWMARK} 2>/dev/null
	ip rule add fwmark ${FWMARK} table 999 priority 999
	ip route replace local 0.0.0.0/0 dev lo table 999

	#ipv6 tproxy mode and udp
	nft "add chain $NFTABLE_NAME ND_MANGLE_V6"
	nft "flush chain $NFTABLE_NAME ND_MANGLE_V6"
	[ -n "$WAN_DEV" ] && nft "add rule $NFTABLE_NAME ND_MANGLE_V6 iifname \"${WAN_DEV}\" counter return"
	nft "add rule $NFTABLE_NAME ND_MANGLE_V6 ip6 daddr @$NFTSET_VPS6 counter return"
	nft "add rule $NFTABLE_NAME ND_MANGLE_V6 ct direction reply counter return"

	nft "add chain $NFTABLE_NAME ND_OUTPUT_MANGLE_V6"
	nft "flush chain $NFTABLE_NAME ND_OUTPUT_MANGLE_V6"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 ip6 daddr @$NFTSET_VPS6 counter return"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 ct direction reply counter return"
	nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta mark and 0xff == 0xff counter return"

	[ -n "$RETURN_DNS" ] && {
		for _dns in $(echo $RETURN_DNS | tr ',' ' '); do
			local dns_address=$(echo $_dns | awk -F '#' '{print $1}')
			local dns_port=$(echo $_dns | awk -F '#' '{print $2}')
			local dns_proto=$(echo $_dns | awk -F '#' '{print $3}')
			dns_proto=${dns_proto:-udp}
			case "$dns_proto" in udp|tcp) ;; *) dns_proto="udp" ;; esac
			case "$dns_address" in *://*|"") continue ;; esac
			case "${dns_port:-53}" in ''|*[!0-9]*) continue ;; esac
			case "$dns_address" in
				*::*)
					nft "insert rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 meta l4proto ${dns_proto} ip6 daddr ${dns_address} $(factor ${dns_port:-53} "${dns_proto} dport") counter return"
					log_i18n 1 "$(i18n "Add direct DNS to %s: %s" "nftables" "[${dns_address}]:${dns_port:-53}")"
					;;
				*)
					nft "insert rule $NFTABLE_NAME ND_OUTPUT_MANGLE ip protocol ${dns_proto} ip daddr ${dns_address} $(factor ${dns_port:-53} "${dns_proto} dport") counter return"
					log_i18n 1 "$(i18n "Add direct DNS to %s: %s" "nftables" "${dns_address}:${dns_port:-53}")"
					;;
			esac
		done
	}

	# jump chains
	[ "$PROXY_IPV6" = "1" ] && {
		# Only TCP, UDP Invalid.
		nft "add rule $NFTABLE_NAME mangle_prerouting meta nfproto ipv6 meta l4proto tcp socket transparent 1 mark set ${FWMARK} counter accept comment ND_SOCKET"

		nft "add rule $NFTABLE_NAME mangle_prerouting ${LAN_IIF_MATCH}ip6 daddr != @$NFTSET_DIRECT6 meta nfproto {ipv6} counter jump ND_MANGLE_V6"
		nft "add rule $NFTABLE_NAME mangle_output ip6 daddr != @$NFTSET_DIRECT6 meta nfproto {ipv6} counter jump ND_OUTPUT_MANGLE_V6 comment \"ND_OUTPUT_MANGLE\""
		nft "add rule $NFTABLE_NAME ND_MANGLE_V6 ip6 daddr @$NFTSET_WAN6 counter return comment \"WAN6_IP_RETURN\""
		nft "add rule $NFTABLE_NAME ND_OUTPUT_MANGLE_V6 ip6 daddr @$NFTSET_WAN6 counter return comment \"WAN6_IP_RETURN\""

		ip -6 rule del fwmark ${FWMARK} 2>/dev/null
		ip -6 rule add fwmark ${FWMARK} table 999 priority 999
		ip -6 route replace local ::/0 dev lo table 999
	}

	load_acl

	filter_direct_node_list </dev/null >/dev/null 2>&1 || true

	direct_users=$(config_n_get @global_forwarding[0] direct_users)
	direct_groups=$(config_n_get @global_forwarding[0] direct_groups)
	for u in $direct_users; do
		case "$u" in
			''|[!A-Za-z0-9_]*|*[!A-Za-z0-9_.-]*) continue ;;
		esac
		nft "insert rule $NFTABLE_NAME mangle_output meta skuid \"$u\" counter return comment \"ND_DIRECT\""
		nft "insert rule $NFTABLE_NAME nat_output meta skuid \"$u\" counter return comment \"ND_DIRECT\""
	done
	for g in $direct_groups $DIRECT_GID; do
		case "$g" in
			''|[!A-Za-z0-9_]*|*[!A-Za-z0-9_.-]*) continue ;;
		esac
		nft "insert rule $NFTABLE_NAME mangle_output meta skgid \"$g\" counter return comment \"ND_DIRECT\""
		nft "insert rule $NFTABLE_NAME nat_output meta skgid \"$g\" counter return comment \"ND_DIRECT\""
	done

	log_i18n 0 "%s firewall rules load complete!" "nftables"
}

delete_nftables_batch() {
	local flush_sets="$1"
	local rules tables batch
	if ! rules=$(nft -t -a list table $NFTABLE_NAME 2>&1); then
		if tables=$(nft list tables) && ! printf '%s\n' "$tables" | grep -Fxq "table $NFTABLE_NAME"; then
			return 0
		fi
		printf '%s\n' "$rules" >&2
		return 1
	fi

	local sets="$NFTSET_LOCAL $NFTSET_WAN $NFTSET_DIRECT $NFTSET_VPS"
	sets="$sets $NFTSET_LOCAL6 $NFTSET_WAN6 $NFTSET_DIRECT6 $NFTSET_VPS6"
	batch=$(printf '%s\n' "$rules" | awk -v table="$NFTABLE_NAME" -v sets="$sets" -v flush_sets="$flush_sets" '
		BEGIN {
			count = split(sets, names, /[[:space:]]+/)
			for (i = 1; i <= count; i++) delete_set[names[i]] = 1
		}
		$1 == "chain" && $3 == "{" {
			chain = $2
			if (chain ~ /^ND_[[:alnum:]_]+$/)
				chains[++chain_count] = chain
			next
		}
		$1 == "}" { chain = "" }
		chain ~ /^(dstnat|srcnat|nat_output|mangle_prerouting|mangle_output)$/ && /# handle [0-9]+$/ {
			if (/[[:space:]](jump|goto) ND_[[:alnum:]_]+( comment ".*")?[[:space:]]+# handle / ||
			    /[[:space:]]comment "ND_[[:alnum:]_]+"[[:space:]]+# handle /)
				print "delete rule", table, chain, "handle", $NF
		}
		$1 == "set" && $3 == "{" && $2 ~ /^nd_[[:alnum:]_]+$/ {
			if (flush_sets == 1 || $2 in delete_set)
				sets_to_delete[++set_count] = $2
		}
		END {
			# Flush all NetworkDiversion chains before deleting any of them to remove references between chains.
			for (i = 1; i <= chain_count; i++)
				print "flush chain", table, chains[i]
			for (i = 1; i <= chain_count; i++)
				print "delete chain", table, chains[i]
			for (i = 1; i <= set_count; i++)
				print "delete set", table, sets_to_delete[i]
		}
	') || return 1
	[ -z "$batch" ] || printf '%s\n' "$batch" | nft -f -
}

del_firewall_rule() {
	local status=0
	# Reload the rules and retry if the firewall changes after the snapshot.
	if ! delete_nftables_batch "$1" 2>/dev/null && ! delete_nftables_batch "$1" 2>/dev/null; then
		status=1
	fi

	ip rule del fwmark ${FWMARK} 2>/dev/null
	ip route del local 0.0.0.0/0 dev lo table 999 2>/dev/null

	ip -6 rule del fwmark ${FWMARK} 2>/dev/null
	ip -6 route del local ::/0 dev lo table 999 2>/dev/null

	del_script_mwan3

	[ "$status" = "0" ] && log_i18n 0 "Deleted %s rules." "nftables"
	return "$status"
}

flush_include() {
	[ -n "$FWI" ] || return 0
	mkdir -p "$(dirname "$FWI")"
	echo '#!/bin/sh' > "$FWI"
}

gen_include() {
	[ -n "$FWI" ] || return 0
	flush_include
	local nft_chain_file=$TMP_PATH/ND_RULE.nft
	echo '# NetworkDiversion nftables snapshot' > "$nft_chain_file"
	nft list table $NFTABLE_NAME >> "$nft_chain_file"

	local __nft=" "
	__nft=$(cat <<- EOF
		[ -s "${nft_chain_file}" ] && [ -z "\$(nft list chain $NFTABLE_NAME mangle_prerouting | grep ND_)" ] && nft -f ${nft_chain_file}

		${MY_PATH} update_lan_sets
		${MY_PATH} update_wan_sets
	EOF
	)

	cat <<-EOF >> "$FWI"
	${__nft}

	return 0
	EOF
	return 0
}

start() {
	[ "$ENABLED_DEFAULT_ACL" = "0" ] && [ "$ENABLED_ACLS" = "0" ] && return
	add_firewall_rule
	gen_include
}

stop() {
	[ -z "$(command -v log_i18n)" ] && . "$UTILS_PATH"
	local flush_sets=0
	if [ "$(config_n_get @global[0] flush_set 0)" = "1" ]; then
		flush_sets=1
	fi
	if del_firewall_rule "$flush_sets" && [ "$flush_sets" = "1" ]; then
		log_i18n 0 "Clear %s." "NFTSet"
		uci -q delete ${CONFIG}.@global[0].flush_set
		uci -q commit ${CONFIG}
		rm -rf $TMP_PATH2/geo_output
	fi
	flush_include 2>/dev/null || :
}

arg1=$1
[ $# -gt 0 ] && shift
case $arg1 in
filter_direct_node_list)
	filter_direct_node_list
	;;
mwan3_start)
	mwan3_start
	;;
mwan3_stop)
	mwan3_stop
	;;
update_wan_sets)
	update_wan_sets "$@"
	;;
update_lan_sets)
	update_lan_sets
	;;
stop)
	stop
	;;
start)
	start
	;;
*) ;;
esac
