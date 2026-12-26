#!/bin/sh
# LuCI 后端助手
#
# 目的：让前端不再通过 `sh -c` 执行任意命令（ACL 里不再需要 /bin/sh exec），
# 只暴露下面几个固定动作，路径参数全部由 UCI 配置提供并逐个加引号。
#
# 用法：
#   luci-helper.sh version [binpath]
#   luci-helper.sh check-config <binpath> <configfile>
#   luci-helper.sh log-size  <file>
#   luci-helper.sh log-tail  <file> [maxbytes]
#   luci-helper.sh log-since <file> <offset>
#   luci-helper.sh log-clear <file>
#   luci-helper.sh update-start [force]
#   luci-helper.sh syslog-start
#   luci-helper.sh config-apply <tmp> [dest]

PATH="/usr/sbin:/usr/bin:/sbin:/bin"

CONFIG=AdGuardHome
UPDATE_LOG="/tmp/AdGuardHome_update.log"
UPDATE_LOCK="/var/run/update_core"
UPDATE_PID="/var/run/update_core.pid"
UPDATE_ERR="/var/run/update_core_error"

uci_get() {
	uci -q get "$CONFIG.$CONFIG.$1" 2>/dev/null
}

is_allowed_log() {
	local f="$1" lf wd
	[ -n "$f" ] || return 1
	case "$f" in
		*..*) return 1 ;;
		/tmp/AdGuardHome*|/tmp/AdG*|/var/run/AdG*) return 0 ;;
	esac
	lf=$(uci_get logfile)
	[ -n "$lf" ] && [ "$lf" != "syslog" ] && [ "$f" = "$lf" ] && return 0
	wd=$(uci_get workdir)
	[ -n "$wd" ] && [ "$f" = "${wd%/}/data/querylog.json" ] && return 0
	return 1
}

is_allowed_bin() {
	local b="$1" cfg_bin
	[ -n "$b" ] || return 1
	case "$b" in *..*) return 1 ;; esac
	cfg_bin=$(uci_get binpath)
	[ -n "$cfg_bin" ] || cfg_bin="/usr/bin/AdGuardHome"
	[ "$b" = "$cfg_bin" ] && [ -f "$b" ] && [ -x "$b" ]
}

case "$1" in
version)
	bin="$2"
	[ -n "$bin" ] || bin=$(uci_get binpath)
	[ -n "$bin" ] || bin="/usr/bin/AdGuardHome"
	is_allowed_bin "$bin" || { echo "forbidden binary path" >&2; exit 2; }
	exec "$bin" --version 2>&1
	;;

check-config)
	bin="$2"
	file="$3"
	[ -n "$bin" ] || bin=$(uci_get binpath)
	[ -n "$bin" ] || bin="/usr/bin/AdGuardHome"
	is_allowed_bin "$bin" || { echo "forbidden binary path" >&2; exit 2; }
	cfg_file=$(uci_get configpath)
	[ -n "$cfg_file" ] || cfg_file="/etc/AdGuardHome.yaml"
	case "$file" in *..*) echo "invalid config path" >&2; exit 2 ;; esac
	if [ "$file" != "$cfg_file" ]; then
		case "$file" in /tmp/*) ;; *) echo "forbidden config path" >&2; exit 2 ;; esac
	fi
	[ -f "$file" ] || { echo "config not found: $file" >&2; exit 2; }
	exec "$bin" -c "$file" --check-config 2>&1
	;;

log-size)
	is_allowed_log "$2" || { echo "forbidden log path" >&2; exit 2; }
	[ -f "$2" ] || { echo 0; exit 0; }
	wc -c < "$2"
	;;

log-tail)
	is_allowed_log "$2" || { echo "forbidden log path" >&2; exit 2; }
	[ -f "$2" ] || exit 0
	max="${3:-200000}"
	case "$max" in
		''|*[!0-9]*) max=200000 ;;
	esac
	size=$(wc -c < "$2")
	if [ "$size" -gt "$max" ]; then
		tail -c "$max" "$2"
	else
		cat "$2"
	fi
	;;

log-since)
	is_allowed_log "$2" || { echo "forbidden log path" >&2; exit 2; }
	[ -f "$2" ] || exit 0
	off="${3:-0}"
	case "$off" in
		''|*[!0-9]*) off=0 ;;
	esac
	tail -c +$((off + 1)) "$2"
	;;

log-clear)
	is_allowed_log "$2" || { echo "forbidden log path" >&2; exit 2; }
	[ -f "$2" ] || exit 0
	: > "$2" || exit 1
	echo "cleared"
	;;

update-start)
	force=""
	[ "$2" = "force" ] && force="force"
	if [ -z "$force" ] && [ -f "$UPDATE_PID" ]; then
		oldpid=$(cat "$UPDATE_PID" 2>/dev/null)
		if [ -n "$oldpid" ] && kill -0 "$oldpid" 2>/dev/null; then
			echo "already_running"
			exit 0
		fi
	fi
	rm -f "$UPDATE_ERR"
	: > "$UPDATE_LOG"
	touch "$UPDATE_LOCK"
	/usr/share/AdGuardHome/update_core.sh $force </dev/null >"$UPDATE_LOG" 2>&1 &
	echo "$!" > "$UPDATE_PID"
	echo "started"
	;;

syslog-start)
	(
		/usr/share/AdGuardHome/getsyslog.sh </dev/null >/dev/null 2>&1 &
	)
	sleep 1
	echo "started"
	;;

config-apply)
	tmp="$2"
	dst="$3"
	cfg_dst=$(uci_get configpath)
	[ -n "$cfg_dst" ] || cfg_dst="/etc/AdGuardHome.yaml"
	case "$tmp" in /tmp/*) ;; *) echo "invalid temp path" >&2; exit 2 ;; esac
	case "$tmp" in *..*) echo "invalid temp path" >&2; exit 2 ;; esac
	[ -s "$tmp" ] || exit 1
	[ -n "$dst" ] || dst="$cfg_dst"
	case "$dst" in *..*) echo "forbidden destination path" >&2; exit 2 ;; esac
	[ "$dst" = "$cfg_dst" ] || { echo "forbidden destination path" >&2; exit 2; }
	mv -f "$tmp" "$dst" || exit 1
	/etc/init.d/$CONFIG reload >/dev/null 2>&1
	echo "applied"
	;;

*)
	echo "usage: $0 {version|check-config|log-size|log-tail|log-since|log-clear|update-start|syslog-start|config-apply}" >&2
	exit 1
	;;
esac
