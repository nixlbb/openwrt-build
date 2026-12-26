#!/bin/sh

CONFIG=networkdiversion
DIRECT_GID=9912
APP_PATH=/usr/share/${CONFIG}
TMP_PATH=/tmp/etc/${CONFIG}
TMP_PATH2=${TMP_PATH}_tmp
LOCK_PATH=/var/lock
LOG_FILE=/tmp/log/${CONFIG}.log
TMP_ACL_PATH=${TMP_PATH}/acl
TMP_BIN_PATH=${TMP_PATH}/bin
TMP_IFACE_PATH=${TMP_PATH}/iface
TMP_ROUTE_PATH=${TMP_PATH}/route
TMP_SCRIPT_FUNC_PATH=${TMP_PATH}/script_func
TMP_PROCESS_LIST_PATH=${TMP_PATH}/process_list

. /lib/functions/network.sh

config_get_type() {
	local ret=$(uci -q get "${CONFIG}.${1}" 2>/dev/null)
	echo "${ret:=$2}"
}

config_n_get() {
	local ret=$(uci -q get "${CONFIG}.${1}.${2}" 2>/dev/null)
	echo "${ret:=$3}"
}

config_t_get() {
	local index=${4:-0}
	local ret=$(uci -q get "${CONFIG}.@${1}[${index}].${2}" 2>/dev/null)
	echo "${ret:=${3}}"
}

eval_set_val() {
	local i j _k _v _qv
	for i in "$@"; do
		for j in $i; do
			case "$j" in
				*=*)
					_k="${j%%=*}"
					_v="${j#*=}"
					case "$_k" in
						''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) continue ;;
					esac
					_qv="$(printf '%s' "$_v" | sed "s/'/'\\\\''/g")"
					eval "${_k}='${_qv}'"
					;;
			esac
		done
	done
}

eval_unset_val() {
	local i j
	for i in "$@"; do
		for j in $i; do
			case "$j" in
				''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) continue ;;
			esac
			unset "$j"
		done
	done
}

eval_cache_var() {
	[ -s "$TMP_PATH/var" ] && . "$TMP_PATH/var"
}

get_cache_var() {
	local key="${1}"
	local raw
	[ -n "${key}" ] && [ -s "$TMP_PATH/var" ] || return 0
	raw="$(grep "^${key}=" "$TMP_PATH/var" 2>/dev/null | tail -n 1 | cut -d '=' -f 2-)"
	[ -n "${raw}" ] || return 0
	case "${raw}" in
		\'*\')
			raw="${raw#\'}"
			raw="${raw%\'}"
			raw="$(printf '%s' "${raw}" | sed "s/'\\\\''/'/g")"
			;;
		\"*\")
			raw="${raw#\"}"
			raw="${raw%\"}"
			;;
	esac
	printf '%s\n' "${raw}"
}

del_cache_var() {
	local key="${1}" _ekey
	[ -n "${key}" ] && [ -f "${TMP_PATH}/var" ] && {
		_ekey="$(printf '%s' "${key}" | sed 's/[][\\.^$*+?(){}|/]/\\&/g')"
		local _tmp_var="${TMP_PATH}/var.tmp.$$"
		sed "/^${_ekey}=/d" "$TMP_PATH/var" > "$_tmp_var" 2>/dev/null && mv -f "$_tmp_var" "$TMP_PATH/var" 2>/dev/null || rm -f "$_tmp_var"
	}
}

set_cache_var() {
	local key="${1}"
	shift 1
	[ -n "${key}" ] && {
		del_cache_var ${key}
		local val="$@"
		[ -n "${val}" ] && {
			[ ! -d $TMP_PATH ] && mkdir -p $TMP_PATH
			local _qval
			_qval="$(printf '%s' "$val" | sed "s/'/'\\\\''/g")"
			printf "%s='%s'\n" "${key}" "${_qval}" >> "$TMP_PATH/var"
			eval "${key}='${_qval}'"
		}
	}
}

echolog() {
	printf '%s\n' "$*" >> "$LOG_FILE"
}

echolog_date() {
	local d="$(date "+%Y-%m-%d %H:%M:%S")"
	echolog "$d: $*"
}

i18n() {
	echo "$(ucode ${APP_PATH}/i18n.uc "$@")"
}

log() {
	local num="$1"
	shift
	local content="$@"
	local indent=""
	case "$num" in ''|*[!0-9]*) num=0 ;; esac
	if [ "$num" -ge 1 ]; then
		for i in $(seq 1 ${num}); do
			indent="${indent}  "
		done
		echolog_date "${indent}- ${content}"
	else
		echolog_date "${content}"
	fi
}

log_i18n() {
	local num="$1"
	shift
	log ${num} "$(i18n "$@")"
}

clean_log() {
	[ -f "$LOG_FILE" ] || return 0
	logsnum=$(wc -l < "$LOG_FILE" 2>/dev/null)
	[ "${logsnum:-0}" -gt 1000 ] && {
		tail -n 200 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv -f "${LOG_FILE}.tmp" "$LOG_FILE"
		log_i18n 0 "Log file is too long, clear it!"
	}
}

lua_api() {
	local func=${1}
	shift
	[ -z "${func}" ] && {
		echo ""
		return
	}
	ucode "${APP_PATH}/api.uc" "${func}" "$@"
}

check_host() {
	local f=${1}
	a=$(echo $f | grep "\/")
	[ -n "$a" ] && return 1
	# Determine if it contains Chinese characters.
	local tmp=$(printf '%s' "$f" | awk '{gsub(/[!-~]/,"",$0); print}')
	[ -n "$tmp" ] && return 1
	return 0
}

first_type() {
	[ "${1#/}" != "$1" ] && [ -x "$1" ] && echo "$1" && return
	for p in "/bin/$1" "/usr/bin/$1" "${TMP_BIN_PATH:-/tmp}/$1"; do
		[ -x "$p" ] && echo "$p" && return
	done
	command -v "$1" 2>/dev/null || command -v "$2" 2>/dev/null
}

get_enabled_anonymous_secs() {
	uci -q show "${CONFIG}" | grep "${1}\[.*\.enabled='1'" | cut -d '.' -sf2
}

get_geoip() {
	local geo_output_path="$TMP_PATH2/geo_output"
	mkdir -p ${geo_output_path}
	local geoip_code="$1"
	local geoip_type_flag=""
	local output_path="${geo_output_path}/geoip-${geoip_code}-$2"
	[ ! -s "${output_path}" ] && {
		local geoip_path="$(config_n_get @global_rules[0] v2ray_location_asset /usr/share/Xray)"
		geoip_path="${geoip_path%*/}/geoip.dat"
		local bin="$(first_type $(config_n_get @global_app[0] geoview_file) geoview)"
		[ -n "$bin" ] && [ -s "$geoip_path" ] || { echo ""; return; }
		case "$2" in
			"ipv4") geoip_type_flag="-ipv6=false" ;;
			"ipv6") geoip_type_flag="-ipv4=false" ;;
		esac
		local _tmp_geo="${output_path}.tmp.$$"
		if "$bin" -input "$geoip_path" -list "$geoip_code" $geoip_type_flag -lowmem=true -output "$_tmp_geo" && [ -s "$_tmp_geo" ]; then
			mv -f "$_tmp_geo" "$output_path" 2>/dev/null || rm -f "$_tmp_geo"
		else
			rm -f "$_tmp_geo"
		fi
	}
	[ -s "${output_path}" ] && cat "${output_path}"
}

get_host_ip() {
	local host=$2
	local count=$3
	[ -z "$count" ] && count=3
	local isip=""
	local ip=""
	if [ "$1" = "ipv6" ]; then
		isip=$(printf '%s\n' "$host" | grep -E '^\[?([A-Fa-f0-9]{0,4}:){2,7}[A-Fa-f0-9]{0,4}\]?$')
		if [ -n "$isip" ]; then
			ip=$(printf '%s' "$host" | tr -d '[]')
		fi
	else
		isip=$(printf '%s\n' "$host" | grep -E '^([0-9]{1,3}\.){3}[0-9]{1,3}$')
		[ -n "$isip" ] && ip=$isip
	fi
	[ -z "$isip" ] && {
		local t=4
		[ "$1" = "ipv6" ] && t=6
		local vpsrip=$(resolveip -$t -t $count $host | awk 'NR==1{print}')
		ip=$vpsrip
	}
	[ -n "$ip" ] && echo "$ip"
}

get_node_host_ip() {
	local ip
	local address=$(config_n_get $1 address)
	[ -n "$address" ] && {
		local use_ipv6=$(config_n_get $1 use_ipv6)
		local network_type="ipv4"
		[ "$use_ipv6" = "1" ] && network_type="ipv6"
		ip=$(get_host_ip $network_type $address)
	}
	echo $ip
}

get_ip_port_from() {
	local __host=${1}; shift 1
	local __ipv=${1}; shift 1
	local __portv=${1}; shift 1
	local __ucipriority=${1}; shift 1

	local val1 val2
	if [ -n "${__ucipriority}" ]; then
		val2=$(config_n_get ${__host} port $(echo $__host | sed -n 's/^.*[:#]\([0-9]*\)$/\1/p'))
		val1=$(config_n_get ${__host} address "${__host%%${val2:+[:#]${val2}*}}")
	else
		val2=$(echo $__host | sed -n 's/^.*[:#]\([0-9]*\)$/\1/p')
		val1="${__host%%${val2:+[:#]${val2}*}}"
	fi
	case "$__ipv" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) return 1 ;; esac
	case "$__portv" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) return 1 ;; esac
	local _qv1 _qv2
	_qv1="$(printf '%s' "$val1" | sed "s/'/'\\\\''/g")"
	_qv2="$(printf '%s' "$val2" | sed "s/'/'\\\\''/g")"
	eval "${__ipv}='${_qv1}'; ${__portv}='${_qv2}'" 
}

host_from_url(){
	local f=${1}

	## Remove protocol part of url  ##
	f="${f##http://}"
	f="${f##https://}"
	f="${f##ftp://}"
	f="${f##sftp://}"

	## Remove username and/or username:password part of URL  ##
	f="${f##*:*@}"
	f="${f##*@}"

	## Remove rest of urls ##
	f="${f%%/*}"
	echo "${f%%:*}"
}

hosts_foreach() {
	local __hosts_var="${1}"; shift 1
	case "${__hosts_var}" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) return 1 ;; esac
	local __hosts
	eval "__hosts=\$${__hosts_var}"
	local __func="${1}"; shift 1
	case "${__func}" in ''|[!A-Za-z_]*|*[!A-Za-z0-9_]*) return 1 ;; esac
	local __default_port="${1}"; shift 1
	local __ret=1

	[ -z "${__hosts}" ] && return 0
	local __ip __port __host
	for __host in $(printf '%s' "$__hosts" | sed 's/[ ,]/\n/g'); do
		get_ip_port_from "$__host" "__ip" "__port"
		"${__func}" "${__host}" "${__ip}" "${__port:-${__default_port}}" "$@"
		__ret=$?
		[ ${__ret} -ge ${ERROR_NO_CATCH:-1} ] && return ${__ret}
	done
}

check_port_exists() {
	local port=$1
	local protocol=$2
	[ -n "$protocol" ] || protocol="tcp,udp"
	local flags="-tuln"
	[ "$protocol" = "tcp" ] && flags="-tln"
	[ "$protocol" = "udp" ] && flags="-uln"
	netstat "$flags" 2>/dev/null | awk -v p="$port" -v proto="$protocol" '
		{
			if (proto == "tcp" && $1 !~ /^tcp/) next
			if (proto == "udp" && $1 !~ /^udp/) next
			if (proto == "tcp,udp" && $1 !~ /^(tcp|udp)/) next
			addr = $4
			sub(/^.*:/, "", addr)
			if (addr == p) c++
		}
		END { print c + 0 }
	'
}

get_new_port() {
	local default_start_port=2001
	local min_port=1025
	local max_port=49151
	local port="$1" # Required parameter; please pass "auto" if you want it to be automatic.
	local protocol=$(echo "$2" | tr 'A-Z' 'a-z')
	local is_auto
	if [ "$port" = "auto" ]; then
		is_auto=1
		local last_get_new_port_auto=$(get_cache_var "last_get_new_port_auto")
		if [ -n "$last_get_new_port_auto" ]; then
			port=$((last_get_new_port_auto + 1))
		else
			port=$default_start_port
		fi
	fi
	case "$port" in ''|*[!0-9]*) port=$default_start_port ;; esac
	([ "$port" -lt "$min_port" ] || [ "$port" -gt "$max_port" ]) && port=$default_start_port
	local start_port=$port
	while :; do
		local result=$(check_port_exists "$port" "$protocol")
		if [ "$is_auto" = "1" ] && [ -n "$(get_cache_var "get_port_${port}")" ]; then
			# The port has already been allocated, continue to the next port.
			result=1
		fi
		[ "$result" = "0" ] && break
		if [ "$port" -lt "$max_port" ]; then
			# If the port is smaller than the maximum port, increment by 1 and continue.
			port=$((port + 1))
		else
			port=$min_port
		fi
		[ "$port" -eq "$start_port" ] && return 1
	done
	if [ "$is_auto" = "1" ]; then
		# Set cache to prevent the port from being allocated again.
		set_cache_var "get_port_${port}" "1"
		set_cache_var "last_get_new_port_auto" "$port"
	fi
	echo "$port"
}

has_1_65535() {
	local val="$1"
	val="$(printf '%s' "$val" | tr ':' '-')"
	case ",$val," in
		*,1-65535,*) return 0 ;;
		*) return 1 ;;
	esac
}

add_ip2route() {
	local ip=$(get_host_ip "ipv4" $1)
	[ -z "$ip" ] && {
		log 1 "$(i18n "Unable to resolve [%s], route table addition failed!" "${1}")"
		return 1
	}
	local remarks="${1}"
	[ "$remarks" != "$ip" ] && remarks="${1}(${ip})"

	local gateway device
	network_get_gateway gateway "$2"
	network_get_device device "$2"
	[ -z "${device}" ] && device=$(ubus call "network.interface.$2" status 2>/dev/null | jsonfilter -e '@.device' 2>/dev/null)
	[ -z "${device}" ] && [ -d "/sys/class/net/$2" ] && device="$2"
	[ -z "${device}" ] && device="$2"

	if [ -n "${gateway}" ]; then
		mkdir -p "$TMP_ROUTE_PATH"
		ip route replace ${ip}/32 via ${gateway} dev ${device} >/dev/null 2>&1
		grep -qxF "$ip" "$TMP_ROUTE_PATH/${device}" 2>/dev/null || echo "$ip" >> "$TMP_ROUTE_PATH/${device}"
		log 1 "$(i18n "[%s] was successfully added to the routing table of interface [%s]!" "${remarks}" "${device}")"
	else
		log 1 "$(i18n "Adding [%s] to the [%s] routing table failed! The reason is that the [%s] gateway cannot be found." "${remarks}" "${device}" "${device}")"
	fi
}

delete_ip2route() {
	[ -d "${TMP_ROUTE_PATH}" ] && {
		for interface in $(ls ${TMP_ROUTE_PATH}); do
			for ip in $(cat ${TMP_ROUTE_PATH}/${interface}); do
				ip route del ${ip}/32 dev ${interface} >/dev/null 2>&1
			done
		done
	}
}

ln_run() {
	local queue_run=${1}
	local file_func=${2}
	local ln_name=${3}
	local output=${4}
	shift 4;

	if [  "${file_func%%/*}" != "${file_func}" ]; then
		[ ! -L "${file_func}" ] && {
			ln -s "${file_func}" "${TMP_BIN_PATH}/${ln_name}" >/dev/null 2>&1
			file_func="${TMP_BIN_PATH}/${ln_name}"
		}
		[ -x "${file_func}" ] || log 1 "$(i18n "%s does not have execute permissions and cannot be started: %s %s" "$(readlink ${file_func})" "${file_func}" "$*")"
	fi
	#echo "${file_func} $*" >&2
	[ -n "${file_func}" ] || {
		log 1 "$(i18n "%s not found, unable to start..." "${ln_name}")"
		return 1
	}

	[ "${queue_run}" = "1" ] && {
		mkdir -p $TMP_PROCESS_LIST_PATH
		process_count=$(ls $TMP_PROCESS_LIST_PATH | grep -v "^_" | wc -l)
		process_count=$((process_count + 1))
		echo "${file_func:-log 1 "${ln_name}"} $@ >${output}" > $TMP_PROCESS_LIST_PATH/$process_count
		return
	}

	${file_func:-log 1 "${ln_name}"} "$@" </dev/null >"${output}" 2>&1 &

	[ -n "$NO_REC_PROCESS" ] && return

	process_count=$(ls $TMP_SCRIPT_FUNC_PATH | grep -v "^_" | wc -l)
	process_count=$((process_count + 1))
	echo "${file_func:-log 1 "${ln_name}"} $@ >${output}" > $TMP_SCRIPT_FUNC_PATH/$process_count
}

run_process_queue() {
	[ -d ${TMP_PROCESS_LIST_PATH} ] && {
		mkdir -p ${TMP_SCRIPT_FUNC_PATH}
		for filename in $(ls ${TMP_PROCESS_LIST_PATH}); do
			cmd=$(cat ${TMP_PROCESS_LIST_PATH}/${filename})
			cmd_check=$(printf '%s' "$cmd" | awk -F '>' '{print $1}' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
			[ -n "$cmd_check" ] || continue
			escape_cmd="$(printf '%s' "$cmd_check" | sed 's/[][\.^$*+?(){}|]/\\&/g')"
			icount=$(busybox pgrep -af "${escape_cmd}" 2>/dev/null | awk '!/pgrep/ && !/awk/ {c++} END {print c+0}')
			if [ "$icount" -eq 0 ]; then
				case "$cmd" in
					*';'*|*'&'*|*'|'*|*'`'*|*'$'*|*'>'*|*'<'*|*'\'*|*'
'*)
						log 1 "Refusing unsafe queued command: ${cmd_check}"
						;;
					*)
						# shellcheck disable=SC2086
						nohup $cmd_check </dev/null >/dev/null 2>&1 &
						;;
				esac
			fi
			mv -f ${TMP_PROCESS_LIST_PATH}/${filename} ${TMP_SCRIPT_FUNC_PATH}/queued_${filename}
		done
	}
	rm -rf ${TMP_PROCESS_LIST_PATH}
}

kill_all() {
	local pids valid_pids p
	pids=$(pidof "$@") || return 0
	valid_pids=""
	for p in $pids; do
		case "$p" in ''|*[!0-9]*) continue ;; *) valid_pids="${valid_pids:+${valid_pids} }${p}" ;; esac
	done
	[ -n "$valid_pids" ] || return 0
	kill -TERM $valid_pids >/dev/null 2>&1
	sleep 1
	kill -KILL $valid_pids >/dev/null 2>&1
}

resolve_net_device() {
	local name="$1"
	local dev=""
	[ -z "$name" ] && return 0
	if [ -n "$(command -v ubus)" ] && [ -n "$(command -v jsonfilter)" ]; then
		dev=$(ubus call "network.interface.${name}" status 2>/dev/null | jsonfilter -e '@.l3_device' 2>/dev/null)
		[ -z "$dev" ] && dev=$(ubus call "network.interface.${name}" status 2>/dev/null | jsonfilter -e '@.device' 2>/dev/null)
	fi
	if [ -z "$dev" ]; then
		dev="$name"
	fi
	echo "$dev"
}

get_wan_ips() {
	local family="$1"
	local NET_ADDR=""
	local iface
	local bound_wan=$(config_n_get @global_forwarding[0] wan_iface "")
	if [ -n "$bound_wan" ]; then
		local baddr=""
		if [ "$family" = "ip6" ]; then
			network_get_ipaddr6 baddr "$bound_wan" 2>/dev/null
			[ -z "$baddr" ] && baddr=$(ip -6 addr show dev "$(resolve_net_device "$bound_wan")" scope global 2>/dev/null | awk '/inet6 / {sub(/\/.*/, "", $2); print $2; exit}')
			case "$baddr" in ""|fe80*) baddr="" ;; esac
		else
			network_get_ipaddr baddr "$bound_wan" 2>/dev/null
			[ -z "$baddr" ] && baddr=$(ip -4 addr show dev "$(resolve_net_device "$bound_wan")" scope global 2>/dev/null | awk '/inet / {sub(/\/.*/, "", $2); print $2; exit}')
			case "$baddr" in ""|"0.0.0.0") baddr="" ;; esac
		fi
		[ -n "$baddr" ] && { echo "$baddr"; return 0; }
	fi
	local INTERFACES=$(ubus call network.interface dump | jsonfilter -e \
			'@.interface[!(@.interface ~ /lan/) && !(@.l3_device ~ /\./) && @.route[0]].interface')
	for iface in $INTERFACES; do
		local addr
		if [ "$family" = "ip6" ]; then
			network_get_ipaddr6 addr "$iface"
			case "$addr" in
				""|fe80*) continue ;;
			esac
		else
			network_get_ipaddr addr "$iface"
			case "$addr" in
				""|"0.0.0.0") continue ;;
			esac
		fi
		case " $NET_ADDR " in
			*" $addr "*) ;;
			*) NET_ADDR="${NET_ADDR:+$NET_ADDR }$addr" ;;
		esac
	done
	echo "$NET_ADDR"
}

get_lan_devices() {
	local zone zones networks network device
	zones=$(uci -q show firewall | awk -F '[.=]' '
		$3 == "zone" { zones[$2] = 1 }
		$3 == "name" && $4 == "\047lan\047" && zones[$2] { print $2 }
	')
	for zone in $zones; do
		networks="$networks $(uci -q get "firewall.$zone.network")"
	done
	[ -n "$zones" ] || networks=lan

	for network in $networks; do
		network_get_device device "$network" && printf '%s\n' "$device"
	done | sort -u
}

get_lan_cidrs() {
	local family="$1" device
	shift
	for device in "$@"; do
		ip -o "-$family" addr show dev "$device" 2>/dev/null
	done | awk 'NF >= 4 && !seen[$4]++ { print $4 }'
}

get_local_ips() {
	local family="$1"
	local ALL_IPS WAN_IPS ip NET_ADDR
	if [ "$family" = "ip6" ]; then
		ALL_IPS=$(ip -o -6 addr show scope global | awk '{print $4}' | cut -d/ -f1)
		WAN_IPS=$(get_wan_ips ip6)
	else
		ALL_IPS=$(ip -o -4 addr show scope global | awk '{print $4}' | cut -d/ -f1)
		WAN_IPS=$(get_wan_ips ip4)
	fi
	# Supplementary loop (not included in scope global)
	[ "$family" = "ip6" ] && ALL_IPS="$ALL_IPS ::1"
	[ "$family" != "ip6" ] && ALL_IPS="$ALL_IPS 127.0.0.1"
	for ip in $ALL_IPS; do
		case "$ip" in
			""|0.0.0.0|::) continue ;;
		esac
		case " $WAN_IPS " in
			*" $ip "*) continue ;;
		esac
		case " $NET_ADDR " in
			*" $ip "*) ;;
			*) NET_ADDR="${NET_ADDR:+$NET_ADDR }$ip" ;;
		esac
	done
	for ip in $NET_ADDR; do
		echo "$ip"
	done
}
