#!/bin/sh
# AdGuardHome 内核更新脚本
#
# 通道：core_version=beta 取最新 -b.N 预发布，否则取 latest 正式版。
# 下载：仅使用 GitHub 直连。
# 校验：下载后检查体积与 tar 结构，错误页不会被当成内核写入。

PATH="/usr/sbin:/usr/bin:/sbin:/bin"
update_mode=$1
binpath=$(uci get AdGuardHome.AdGuardHome.binpath)
if [ -z "$binpath" ]; then
	uci set AdGuardHome.AdGuardHome.binpath="/tmp/AdGuardHome/AdGuardHome"
	binpath="/tmp/AdGuardHome/AdGuardHome"
fi
[ ! -d "${binpath%/*}" ] && mkdir -p "${binpath%/*}"
upxflag=$(uci get AdGuardHome.AdGuardHome.upxflag 2>/dev/null)

[ -z "${upxflag}" ] && upxflag=off
enabled=$(uci get AdGuardHome.AdGuardHome.enabled 2>/dev/null)
core_version=$(uci get AdGuardHome.AdGuardHome.core_version 2>/dev/null)
case "${core_version}" in
beta)
	core_api_url=https://api.github.com/repos/AdguardTeam/AdGuardHome/releases
;;
*)
	core_api_url=https://api.github.com/repos/AdguardTeam/AdGuardHome/releases/latest
;;
esac
core_release_url=https://github.com/AdguardTeam/AdGuardHome/releases/latest
core_download_url='https://github.com/AdguardTeam/AdGuardHome/releases/download/${Cloud_Version}/AdGuardHome_linux_${Arch}.tar.gz'

PIDFILE=/var/run/update_core.pid

# 用 PID 文件判断/终止上一次更新。
Check_Task(){
	local pid
	pid=$(cat "$PIDFILE" 2>/dev/null)
	case "$pid" in ''|*[!0-9]*) pid="" ;; esac
	if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ "$pid" != "$$" ]; then
		if [ "$1" = "force" ]; then
			printf '%b\n' "执行: 强制更新核心"
			printf '%b\n' "停止正在运行的更新任务 (PID $pid) ..."
			kill -TERM "$pid" 2>/dev/null
			sleep 1
			kill -KILL "$pid" 2>/dev/null
		else
			printf '%b\n' "已有更新任务在运行 (PID $pid), 请等待其结束或使用强制更新!"
			EXIT 2
		fi
	fi
	echo $$ > "$PIDFILE"
}

Check_Downloader(){
	which curl > /dev/null 2>&1 && PKG="curl" && return
	printf '%b\n' "\n未安装 curl"
	which wget > /dev/null 2>&1 && PKG="wget" && return
	echo "未安装 curl 和 wget, 无法检测更新!" && EXIT 1
}


RANKED_GH_PROXIES=""
GH_PROXIES_READY=0

norm_proxy_prefix(){
	local s
	s=$(echo "$1" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
	[ -n "$s" ] || return 0
	case "$s" in
		*/) ;;
		*) s="${s}/" ;;
	esac
	echo "$s"
}

Get_Ranked_GH_Proxies(){
	if [ "$GH_PROXIES_READY" = "1" ]; then
		return 0
	fi
	GH_PROXIES_READY=1
	local enabled_flag raw_list item p candidates seen alive_file attempt out hc sec ms desc ordered
	enabled_flag=$(uci -q get AdGuardHome.AdGuardHome.gh_proxy_enabled 2>/dev/null)
	if [ "$enabled_flag" != "1" ]; then
		RANKED_GH_PROXIES=""
		return 0
	fi

	raw_list=$(uci -q get AdGuardHome.AdGuardHome.gh_proxy_list 2>/dev/null)
	candidates=""
	seen=" "
	for item in $raw_list; do
		p=$(norm_proxy_prefix "$item")
		[ -n "$p" ] || continue
		case "$seen" in
			*" $p "*) continue ;;
		esac
		seen="${seen}${p} "
		candidates="${candidates}${p} "
	done

	if [ -z "$candidates" ]; then
		RANKED_GH_PROXIES=""
		return 0
	fi

	alive_file=$(mktemp /tmp/agh_gh_proxy.XXXXXX 2>/dev/null) || alive_file="/tmp/agh_gh_proxy.$$"
	: > "$alive_file"

	for p in $candidates; do
		attempt=0
		ok_probe=0
		while [ "$attempt" -lt 2 ]; do
			attempt=$((attempt + 1))
			if [ "$PKG" = "curl" ]; then
				out=$(curl -s --proto '=http,https' --proto-redir '=http,https' -o /dev/null --connect-timeout 4 --max-time 8 -A "Mozilla/5.0" -w "%{http_code}:%{time_total}" "$p" 2>/dev/null)
				hc=$(echo "$out" | cut -d: -f1)
				sec=$(echo "$out" | cut -d: -f2)
				case "$hc" in
					[0-9][0-9][0-9])
						if [ "$hc" -ge 200 ] && [ "$hc" -lt 500 ]; then
							ms=$(awk -v t="$sec" 'BEGIN{printf "%d", t * 1000 + 0.5}' 2>/dev/null)
							[ -n "$ms" ] || ms=9999
							printf "%s %s
" "$ms" "$p" >> "$alive_file"
							ok_probe=1
							break
						fi
						;;
				esac
			else
				if wget -q -T 8 -O /dev/null "$p" >/dev/null 2>&1; then
					printf "%s %s
" "$attempt" "$p" >> "$alive_file"
					ok_probe=1
					break
				fi
			fi
		done
		if [ "$ok_probe" != "1" ]; then
			printf '%b\n' "GitHub 代理测速超时或不可达，已放弃: $p"
		fi
	done

	ordered=""
	desc=""
	if [ -s "$alive_file" ]; then
		while read -r ms p; do
			[ -n "$p" ] || continue
			ordered="${ordered}${p}
"
			if [ "$PKG" = "curl" ]; then
				if [ -n "$desc" ]; then
					desc="${desc} -> ${p} (${ms}ms)"
				else
					desc="${p} (${ms}ms)"
				fi
			else
				if [ -n "$desc" ]; then
					desc="${desc} -> ${p}"
				else
					desc="${p}"
				fi
			fi
		done <<EOF_PROXIES
$(sort -n -k1,1 "$alive_file")
EOF_PROXIES
	fi
	rm -f "$alive_file" 2>/dev/null

	if [ -n "$ordered" ]; then
		printf '%b\n' "GitHub 代理优选顺序: ${desc}"
		RANKED_GH_PROXIES=$(printf "%b" "$ordered")
	else
		printf '%b\n' "所有 GitHub 代理预设地址均不可用，尝试直连 GitHub。"
		RANKED_GH_PROXIES=""
	fi
}

# 将代理前缀与原始 URL 组合；直连时传空前缀
Proxy_URL(){
	local prefix="$1" url="$2"
	if [ -n "$prefix" ]; then
		echo "${prefix}${url}"
	else
		echo "$url"
	fi
}

# 遍历优选代理列表（或直连），输出第一个成功获取到的版本号
Fetch_Text_With_Proxy(){
	local url="$1" parser_mode="$2" prefix target body ver
	Get_Ranked_GH_Proxies
	if [ -z "$RANKED_GH_PROXIES" ]; then
		_fetch_version_once "$url" "$parser_mode"
		return $?
	fi
	for prefix in $RANKED_GH_PROXIES; do
		target=$(Proxy_URL "$prefix" "$url")
		ver=$(_fetch_version_once "$target" "$parser_mode")
		if [ -n "$ver" ]; then
			echo "$ver"
			return 0
		fi
		printf '%b\n' "  代理请求失败，尝试下一个: $prefix" >&2
	done
	return 1
}

_fetch_version_once(){
	local url="$1" mode="$2" ver=""
	case "$mode" in
		beta_atom)
			if [ "${PKG}" = "curl" ]; then
				ver="$(curl -sS -L --proto '=http,https' --proto-redir '=http,https' --connect-timeout 10 --max-time 30 "$url" 2>/dev/null 					| grep -o 'releases/tag/v[0-9][0-9A-Za-z.+-]*' | sed 's#.*/##' 					| grep -E 'b\.[0-9]+$' | head -n 1)"
			else
				ver="$(wget -q -T 30 -O - "$url" 2>/dev/null 					| grep -o 'releases/tag/v[0-9][0-9A-Za-z.+-]*' | sed 's#.*/##' 					| grep -E 'b\.[0-9]+$' | head -n 1)"
			fi
			;;
		api_tag)
			if [ "${PKG}" = "curl" ]; then
				ver="$(curl -sS -L --proto '=http,https' --proto-redir '=http,https' --connect-timeout 10 --max-time 30 "$url" 2>/dev/null 					| grep -o '"tag_name"[^,]*' | head -n 1 | cut -d'"' -f4)"
			else
				ver="$(wget -q -T 10 -O - "$url" 2>/dev/null 					| grep -o '"tag_name"[^,]*' | head -n 1 | cut -d'"' -f4)"
			fi
			;;
		release_page)
			if [ "${PKG}" = "curl" ]; then
				ver="$(curl -sS --proto '=http,https' --proto-redir '=http,https' -o /dev/null -w '%{url_effective}' -L 					--connect-timeout 10 --max-time 30 "$url" 2>/dev/null 					| sed -n 's#.*/tag/\(v[0-9][0-9.]*\).*#\1#p')"
			else
				ver="$(wget -q -T 15 -O - "$url" 2>/dev/null 					| grep -o '/releases/tag/v[0-9][0-9.]*' | head -n 1 | sed 's#.*/##')"
			fi
			;;
		upx_tag)
			if [ "${PKG}" = "curl" ]; then
				ver="$(curl -sS --proto '=http,https' --proto-redir '=http,https' -o /dev/null -w '%{url_effective}' -L 					--connect-timeout 10 --max-time 30 "$url" 2>/dev/null 					| sed -n 's#.*/tag/v\([0-9][0-9.]*\).*#\1#p')"
			else
				ver="$(wget -q -T 15 -O - "$url" 2>/dev/null 					| grep -o '/releases/tag/v[0-9][0-9.]*' | head -n 1 | sed 's#.*/tag/v##')"
			fi
			;;
	esac
	echo "$ver"
}

# 返回形如 v1.0.1 / v1.1.0-b.1 的版本号，失败输出空串。
# 正式版走 /releases/latest，测试版走 releases.atom（支持 GitHub 代理测速优选与自动切换）。
Get_Cloud_Version(){
	local ver="" atom="https://github.com/AdguardTeam/AdGuardHome/releases.atom"
	if [ "${core_version}" = "beta" ]; then
		ver="$(Fetch_Text_With_Proxy "$atom" "beta_atom")"
		[ -n "${ver}" ] && { echo "${ver}"; return; }
	fi
	ver="$(Fetch_Text_With_Proxy "${core_api_url}" "api_tag")"
	[ -n "${ver}" ] && { echo "${ver}"; return; }
	ver="$(Fetch_Text_With_Proxy "${core_release_url}" "release_page")"
	[ -n "${ver}" ] && { echo "${ver}"; return; }
	echo ""
}

# 使用优选 GitHub 代理（或直连）下载；成功返回 0，实际使用的 URL 写入 $3。
Try_Download(){
	local out="$1" url="$2" srcfile="$3" minsize="${4:-1000000}" size prefix final_url
	Get_Ranked_GH_Proxies
	printf '%b\n' "\n[2/4] 下载文件"
	printf '%b\n' "  文件: ${url##*/}"

	if [ -z "$RANKED_GH_PROXIES" ]; then
		rm -f "$out"
		printf '%b\n' "  通道: GitHub 直连"
		if ${Downloader} "$out" "$url" >/dev/null 2>&1; then
			size=$(wc -c < "$out" 2>/dev/null || echo 0)
			if [ "${size:-0}" -ge "${minsize}" ]; then
				echo "$url" > "$srcfile"
				printf '%b\n' "  结果: 成功 (${size} 字节)"
				return 0
			fi
		fi
		rm -f "$out"
		return 1
	fi

	for prefix in $RANKED_GH_PROXIES; do
		rm -f "$out"
		final_url=$(Proxy_URL "$prefix" "$url")
		printf '%b\n' "  通道: GitHub 代理 (${prefix})"
		if ${Downloader} "$out" "$final_url" >/dev/null 2>&1; then
			size=$(wc -c < "$out" 2>/dev/null || echo 0)
			if [ "${size:-0}" -ge "${minsize}" ]; then
				echo "$final_url" > "$srcfile"
				printf '%b\n' "  结果: 成功 (${size} 字节)"
				return 0
			fi
		fi
		printf '%b\n' "  下载失败，自动切换下一个代理..."
		rm -f "$out"
	done

	printf '%b\n' "  所有代理均下载失败，尝试 GitHub 直连..."
	if ${Downloader} "$out" "$url" >/dev/null 2>&1; then
		size=$(wc -c < "$out" 2>/dev/null || echo 0)
		if [ "${size:-0}" -ge "${minsize}" ]; then
			echo "$url" > "$srcfile"
			printf '%b\n' "  结果: 直连成功 (${size} 字节)"
			return 0
		fi
	fi
	rm -f "$out"
	return 1
}

Check_Updates(){
	Check_Downloader
	case "${PKG}" in
	curl)
		Downloader="curl -L -f -sS --proto '=http,https' --proto-redir '=http,https' --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 900 -o"
	;;
	*)
		Downloader="wget -T 60 -O"
	;;
	esac

	printf '%b\n' "======================================================="
	printf '%b\n' " AdGuard Home 核心更新"
	printf '%b\n' "======================================================="
	printf '%b\n' "下载工具: ${PKG}"
	printf '%b\n' "执行文件: ${binpath}"

	printf '%b\n' "\n[1/4] 检查版本"
	Get_Ranked_GH_Proxies
	Cloud_Version="$(Get_Cloud_Version)"
	if [ -z "${Cloud_Version}" ]; then
		printf '%b\n' "  结果: 失败"
		printf '%b\n' "  无法从 GitHub 获取最新版本号。"
		printf '%b\n' "  可能原因: GitHub API 限流、网络无法连接 GitHub 或 DNS 异常。"
		printf '%b\n' "  处理建议: 检查网络或手动设置 update_url 后重试。"
		EXIT 1
	fi
	if [ -f "${binpath}" ]; then
		Current_Version="$(${binpath} --version 2>/dev/null | grep -Eo "v[0-9].+[0-9]" | sed -r 's/(.*), c(.*)/\1/')"
	else
		Current_Version="未知"
	fi
	[ -z "${Current_Version}" ] && Current_Version="未知"
	printf '%b\n' "  当前版本: ${Current_Version}"
	printf '%b\n' "  最新版本: ${Cloud_Version}"

	if [ "${Cloud_Version}" = "${Current_Version}" ] && [ "$1" != "force" ]; then
		printf '%b\n' "\n已是最新版本，无需更新。"
		EXIT 0
	fi

	Update_Core
	EXIT 0
}

UPX_Compress(){
	Arch_upx=$(GET_Arch )
	# 取 UPX 最新 tag（支持 GitHub 代理优选）
	upx_latest_ver="$(Fetch_Text_With_Proxy "https://github.com/upx/upx/releases/latest" "upx_tag")"
	[ -z "${upx_latest_ver}" ] && printf '%b\n' "\n无法获取 UPX 版本, 跳过压缩" && return 0
	upx_name="upx-${upx_latest_ver}-${Arch_upx}_linux.tar.xz"
	printf '%b\n' "\n  下载 UPX 工具: ${upx_name}"
	if ! Try_Download "/tmp/${upx_name}" "https://github.com/upx/upx/releases/download/v${upx_latest_ver}/${upx_name}" /tmp/upx_src 100000; then
		printf '%b\n' "  UPX 下载失败，更新终止。"
		EXIT 1
	else
		printf '%b\n' "  UPX 下载完成"
	fi
	if ! which xz > /dev/null 2>&1; then
		if command -v opkg >/dev/null 2>&1; then
			opkg list 2>/dev/null | grep -q '^xz' || { opkg update >/dev/null 2>&1 && opkg install xz; }
		elif command -v apk >/dev/null 2>&1; then
			apk add xz >/dev/null 2>&1
		else
			echo "软件包 xz 安装失败!" && EXIT 1
		fi
		which xz >/dev/null 2>&1 || { echo "软件包 xz 安装失败!" && EXIT 1; }
	fi
	mkdir -p /tmp/upx-${upx_latest_ver}-${Arch_upx}_linux
	printf '%b\n' "  正在解压 UPX ..."
	xz -d -c "/tmp/${upx_name}" | tar -x -C "/tmp"
	[ ! -f "/tmp/upx-${upx_latest_ver}-${Arch_upx}_linux/upx" ] && printf '%b\n' "\n${upx_name} 解压失败!" && EXIT 1
}

Update_Core(){
	rm -r /tmp/AdGuardHome_Update > /dev/null 2>&1
	mkdir -p "/tmp/AdGuardHome_Update"
	
	Arch=$(GET_Arch )
	[ -z "${Arch}" ] && printf '%b\n' "\n无法识别设备架构，更新终止。" && EXIT 1
	# 不使用 eval: 只替换两个已知占位符, 避免 update_url 里的 shell 元字符被执行
	link=$(uci get AdGuardHome.AdGuardHome.update_url 2>/dev/null)
	[ -z "${link}" ] && link="${core_download_url}"
	link=$(awk -v s="${link}" -v cv="${Cloud_Version}" -v ar="${Arch}" '
	function rep(str, old, new,    out, pos, l) {
		out = ""; l = length(old)
		while ((pos = index(str, old)) > 0) {
			out = out substr(str, 1, pos - 1) new
			str = substr(str, pos + l)
		}
		return out str
	}
	BEGIN {
		s = rep(s, "${Cloud_Version}", cv)
		s = rep(s, "${Arch}", ar)
		print s
	}')

	rm -f /tmp/AdGuardHome_dl_src
	if ! Try_Download "/tmp/AdGuardHome_Update/${link##*/}" "${link}" /tmp/AdGuardHome_dl_src; then
		printf '%b\n' "\n[错误] 核心下载失败：无法从 GitHub 或代理下载。"
		rm -rf /tmp/AdGuardHome_Update
		EXIT 1
	fi
	printf '%b\n' "  实际来源: $(cat /tmp/AdGuardHome_dl_src 2>/dev/null)"
	_dl_file="/tmp/AdGuardHome_Update/${link##*/}"
	_dl_name="${link##*/}"
	_sum_url="${link%/*}/checksums.txt"
	_sum_file="/tmp/AdGuardHome_Update/checksums.txt"
	if command -v sha256sum >/dev/null 2>&1 && Try_Download "$_sum_file" "$_sum_url" /tmp/AdGuardHome_sum_src >/dev/null 2>&1; then
		_exp_sha="$(awk -v f="$_dl_name" '$2 == f || $2 == ("*" f) || $2 == ("./" f) {print tolower($1); exit}' "$_sum_file" 2>/dev/null)"
		if [ -n "$_exp_sha" ]; then
			_got_sha="$(sha256sum "$_dl_file" 2>/dev/null | awk '{print tolower($1)}')"
			if [ "$_got_sha" != "$_exp_sha" ]; then
				printf '%b\n' "  [错误] SHA256 校验失败 (期望: $_exp_sha, 实际: $_got_sha)"
				rm -rf /tmp/AdGuardHome_Update /tmp/AdGuardHome_sum_src
				EXIT 1
			fi
			printf '%b\n' "  SHA256 校验通过: $_got_sha"
		else
			printf '%b\n' "  [警告] checksums.txt 未包含 ${_dl_name}，跳过 SHA256 校验"
		fi
		rm -f "$_sum_file" /tmp/AdGuardHome_sum_src
	else
		printf '%b\n' "  [警告] 未获取到 checksums.txt 或缺少 sha256sum，跳过 SHA256 校验"
	fi
	if [ "${link##*.}" = "gz" ]; then
	printf '%b\n' "\n[3/4] 校验与解压"
		if ! tar -zxf "/tmp/AdGuardHome_Update/${link##*/}" -C "/tmp/AdGuardHome_Update/" 2>/dev/null \
			|| [ ! -s /tmp/AdGuardHome_Update/AdGuardHome/AdGuardHome ]; then
			printf '%b\n' "  结果: 失败\n  下载内容不是合法的 tar.gz 包。"
			rm -rf "/tmp/AdGuardHome_Update" > /dev/null 2>&1
			EXIT 1
		fi
		downloadbin="/tmp/AdGuardHome_Update/AdGuardHome/AdGuardHome"
	else
		downloadbin="/tmp/AdGuardHome_Update/${link##*/}"
	fi
	chmod +x "${downloadbin}"
	printf '%b\n' "  解压完成，核心大小: $(awk 'BEGIN{printf "%.2fMB\n",'$((`ls -l "$downloadbin" | awk '{print $5}'`))'/1000000}')"
	if [ "${upxflag}" != "off" ]; then
		cp -f "$downloadbin" "${downloadbin}.orig" 2>/dev/null
		UPX_Compress
		printf '%b\n' "\n  使用 UPX 压缩，可能需要较长时间 ..."
		/tmp/upx-${upx_latest_ver}-${Arch_upx}_linux/upx $upxflag "$downloadbin" > /dev/null 2>&1
		if "$downloadbin" --version >/dev/null 2>&1; then
			rm -f "${downloadbin}.orig"
			printf '%b\n' "  压缩完成，核心大小: $(awk 'BEGIN{printf "%.2fMB\n",'$((`ls -l "$downloadbin" | awk '{print $5}'`))'/1000000}')"
		else
			mv -f "${downloadbin}.orig" "$downloadbin"
			printf '%b\n' "  UPX 压缩后无法运行，已回退为未压缩版本"
		fi
	else
		printf '%b\n' "  未启用 UPX 压缩，跳过。"
	fi
	/etc/init.d/AdGuardHome stop > /dev/null 2>&1
	printf '%b\n' "\n[4/4] 安装"
	local bakpath="${binpath}.bak"
	rm -f "$bakpath" 2>/dev/null
	if [ -f "$binpath" ]; then
		mv -f "$binpath" "$bakpath" 2>/dev/null
	fi
	if ! mv -f "$downloadbin" "$binpath" >/dev/null 2>&1; then
		cp -f "$downloadbin" "$binpath" >/dev/null 2>&1
	fi
	if [ ! -s "$binpath" ]; then
		if [ -f "$bakpath" ]; then
			mv -f "$bakpath" "$binpath" >/dev/null 2>&1
			printf '%b\n' "  结果: 失败，已回滚保留旧核心。"
		else
			printf '%b\n' "  结果: 失败"
		fi
		printf '%b\n' "  可能是设备空间不足。可开启 UPX 压缩，或把「执行文件路径」改为 /tmp/AdGuardHome。"
		EXIT 1
	fi
	rm -f "$bakpath" 2>/dev/null
	# 只删本次用到的 upx 文件，避免误删 /tmp 下其它 upx* 文件
	[ -n "$upx_name" ] && rm -f "/tmp/${upx_name}" 2>/dev/null
	[ -n "$upx_latest_ver" ] && [ -n "$Arch_upx" ] && rm -rf "/tmp/upx-${upx_latest_ver}-${Arch_upx}_linux" 2>/dev/null
	rm -rf /tmp/AdGuardHome_Update
	chmod +x "${binpath}"
	printf '%b\n' "  已安装: ${binpath}"
	# 与 sirpdboy 原版一致：安装完无条件 restart。
	# restart = stop + start，既清掉 procd 里可能残留的“空实例”状态，
	# 又能在 enabled=0 时重新注册服务、enabled=1 时直接启动
	if [ "${enabled}" = "1" ]; then
		/etc/init.d/AdGuardHome enable >/dev/null 2>&1
		/etc/init.d/AdGuardHome restart >/dev/null 2>&1
		printf '%b\n' "  服务: 已重启"
	else
		printf '%b\n' "  服务: 未启用，跳过自动重启"
	fi
	printf '%b\n' "\n更新完成。"
}

GET_Arch() {
	local Archt=""
	# 兼容 opkg(OpenWrt<24.10) 与 apk(OpenWrt>=24.10) 两种包管理器, 并兜底读取系统架构
	if command -v opkg >/dev/null 2>&1; then
		Archt="$(opkg info kernel 2>/dev/null | grep Architecture | awk -F "[ _]" '{print($2)}')"
	elif [ -f /etc/apk/arch ]; then
		Archt="$(head -n1 /etc/apk/arch 2>/dev/null | awk -F "_" '{print $1}')"
	fi
	if [ -z "${Archt}" ]; then
		Archt="$(cat /etc/openwrt_release /etc/os-release /usr/lib/os-release 2>/dev/null | grep -m1 -E '^(DISTRIB_ARCH|OPENWRT_ARCH)=' | cut -d= -f2 | tr -d "'\"" | cut -d_ -f1)"
	fi
	[ -z "${Archt}" ] && Archt="$(uname -m | cut -d_ -f1)"
	# 与 AdGuardHome 官方 release 资源名保持一致:
	#   amd64 / 386 / arm64 / armv5|6|7 / mips_softfloat / mipsle_softfloat
	#   / mips64_softfloat / mips64le_softfloat / ppc64le / riscv64
	case "${Archt}" in
	"i386"|"i686")
		Arch="386"
	;;
	"x86"|"x86_64"|"amd64")
		Arch="amd64"
	;;
	"aarch64"|"arm64")
		Arch="arm64"
	;;
	"arm"|"armv7"|"armv7l")
		Arch="armv7"
	;;
	"armv6"|"armv6l")
		Arch="armv6"
	;;
	"armv5"|"armv5l")
		Arch="armv5"
	;;
	"mipsel"|"mipsle")
		Arch="mipsle_softfloat"
	;;
	"mips64el"|"mips64le")
		Arch="mips64le_softfloat"
	;;
	"mips")
		Arch="mips_softfloat"
	;;
	"mips64")
		Arch="mips64_softfloat"
	;;
	"ppc64le")
		Arch="ppc64le"
	;;
	"riscv64")
		Arch="riscv64"
	;;
	"powerpc"|"powerpc64"|"ppc")
		printf '%b\n' "不支持的架构: ${Archt} (AdGuardHome 只发布 ppc64le)" >&2
		EXIT 1
	;;
	*)
		printf '%b\n' "不支持的架构: ${Archt}, 若官方有对应版本请提交 issue" >&2
		EXIT 1
	;;
	esac
	echo "$Arch"
}

EXIT(){
	rm -rf /var/run/update_core 2>/dev/null
	[ "$(cat $PIDFILE 2>/dev/null)" = "$$" ] && rm -f "$PIDFILE"
	[ "$1" != "0" ] && touch /var/run/update_core_error
	exit $1
}

main(){
	Check_Task ${update_mode}
	Check_Updates ${update_mode}
}

trap "EXIT 1" TERM INT
touch /var/run/update_core
rm -rf /var/run/update_core_error 2>/dev/null

main
