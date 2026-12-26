#!/bin/sh
## Loop update script

. /usr/share/networkdiversion/utils.sh
LOCK_FILE=${LOCK_PATH}/${CONFIG}_tasks.lock

CFG_UPDATE_INT=0

mkdir -p "${LOCK_PATH}"
exec 99>"$LOCK_FILE"
flock -n 99
if [ "$?" != 0 ]; then
	exit 0
fi

while true
do
	if [ -f "$LOG_FILE" ] && [ "$(wc -c < "$LOG_FILE" 2>/dev/null || echo 0)" -gt 1048576 ]; then
		: > "$LOG_FILE"
	fi

	if [ "$CFG_UPDATE_INT" -ne 0 ]; then

		restart_week_mode=$(config_n_get @global_delay[0] restart_week_mode)
		if [ "$restart_week_mode" = "8" ]; then
			restart_interval_mode=$(config_n_get @global_delay[0] restart_interval_mode)
			case "$restart_interval_mode" in ''|*[!0-9]*|0) restart_interval_mode="" ;; esac
			if [ -n "$restart_interval_mode" ]; then
				restart_interval_min=$((restart_interval_mode * 60))
				[ "$((CFG_UPDATE_INT % restart_interval_min))" -eq 0 ] && { /etc/init.d/$CONFIG restart cron > /dev/null 2>&1 99>&- & }
			fi
		fi

		rules_update_week_mode=$(config_n_get @global_rules[0] update_week_mode)
		if [ "$rules_update_week_mode" = "8" ]; then
			rules_update_interval_mode=$(config_n_get @global_rules[0] update_interval_mode)
			case "$rules_update_interval_mode" in ''|*[!0-9]*|0) rules_update_interval_mode="" ;; esac
			if [ -n "$rules_update_interval_mode" ]; then
				rules_update_interval_min=$((rules_update_interval_mode * 60))
				[ "$((CFG_UPDATE_INT % rules_update_interval_min))" -eq 0 ] && { ucode $APP_PATH/rule_update.uc log all cron > /dev/null 2>&1 99>&- & }
			fi
		fi

	fi

	CFG_UPDATE_INT=$((CFG_UPDATE_INT + 10))

	sleep 600

done 2>>"$LOG_FILE"
