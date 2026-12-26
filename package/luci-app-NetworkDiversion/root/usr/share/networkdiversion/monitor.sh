#!/bin/sh

. /usr/share/networkdiversion/utils.sh
LOCK_FILE=${LOCK_PATH}/${CONFIG}_monitor.lock

is_service_active() {
	[ "$(config_n_get @global[0] enabled 0)" = "1" ] && return 0
	[ "$(config_n_get @global[0] acl_enable 0)" = "1" ] && return 0
	[ "$(config_n_get @global[0] socks_enabled 0)" = "1" ] && return 0
	return 1
}

is_service_active || exit 0
ENABLED=$(config_n_get @global_delay[0] start_daemon 0)
[ "$ENABLED" != 1 ] && exit 0
mkdir -p "${LOCK_PATH}"
exec 9>"$LOCK_FILE"
flock -n 9 || exit 0
sleep 58 9>&-
while [ "$ENABLED" -eq 1 ]; do
	if [ -d "${TMP_SCRIPT_FUNC_PATH}" ]; then
		for filepath in "${TMP_SCRIPT_FUNC_PATH}"/*; do
			[ -f "$filepath" ] || continue
			filename="${filepath##*/}"
			case "$filename" in _*) continue ;; esac
			cmd="$(cat "$filepath")"
			cmd_check="$(printf '%s' "$cmd" | sed 's/[[:space:]]*>.*$//; s/^[[:space:]]*//; s/[[:space:]]*$//')"
			[ -n "$cmd_check" ] || continue
			if ! busybox ps w 2>/dev/null | grep -vE 'grep -Fq|monitor\.sh' | grep -Fq -- "$cmd_check"; then
				case "$cmd_check" in
					*';'*|*'&'*|*'|'*|*'`'*|*'$('*|*'>'*|*'<'*|*'\n'*)
						log 0 "拒绝重启包含不安全字符的命令: ${cmd_check}"
						;;
					*)
						log 0 "${cmd_check} 已崩溃，正在重启。"
						if command -v nohup >/dev/null 2>&1; then
							nohup $cmd_check </dev/null >/dev/null 2>&1 9>&- &
						else
							$cmd_check </dev/null >/dev/null 2>&1 9>&- &
						fi
						;;
				esac
			fi
		done
	fi

	sleep 58 9>&-
	if is_service_active; then
		ENABLED=$(config_n_get @global_delay[0] start_daemon 0)
	else
		ENABLED=0
	fi
done
