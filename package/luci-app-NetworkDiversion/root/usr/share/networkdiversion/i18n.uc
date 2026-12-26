#!/usr/bin/env ucode
'use strict';

const TRANS = {
	// init.d
	'Start after a delay of %s seconds!': '延迟 %s 秒后启动！',
	'The script is already running, do not run it again. Exit.': '脚本已在运行中，请勿重复执行，退出。',
	'Unable to acquire the stop lock. Exiting.': '无法获取停止锁，退出。',
	'Failed or timed out waiting for subscription/rule updates. Restart cancelled.': '等待规则更新失败或超时，已取消重启。',

	// app.sh
	'Note: Dnsmasq (%s) is below 2.90. Upgrading is recommended to improve stability.': '提示：Dnsmasq 版本 (%s) 低于 2.90，建议升级以提升稳定性。',
	'Warning: %s transparent proxy is missing basic dependency %s!': '警告：%s 透明代理缺少基础依赖 %s！',
	'Warning: Not compatible with any transparent proxy system environment.': '警告：当前系统环境不兼容透明代理。',
	'Direct DNS: %s': '直连 DNS：%s',
	'Remote DNS: %s': '远程 DNS：%s',
	'Socks node: [%s]%s is an invalid server address and cannot be started!': 'Socks 节点：[%s]%s 服务器地址无效，无法启动！',
	'Socks node: [%s]%s, start failed %s:%s %s': 'Socks 节点：[%s]%s 启动失败 %s:%s %s',
	'Socks node: [%s]%s, starting %s:%s': 'Socks 节点：[%s]%s 正在启动 %s:%s',
	'For some reason, the configuration for this Socks service has been lost, and its startup has been aborted!': '由于某些原因，此 Socks 服务的配置已丢失，已中止启动！',
	'Analyzing the node configuration of the Socks service...': '正在解析 Socks 服务节点配置…',
	'The task is currently running automatically as a scheduled task; no reconfiguration of the scheduled task is required.': '当前任务正作为定时任务自动运行，无需重新配置定时任务。',
	'Scheduled tasks: Auto stop service.': '定时任务：自动停止服务。',
	'Scheduled tasks: Auto start service.': '定时任务：自动启动服务。',
	'Scheduled tasks: Auto restart service.': '定时任务：自动重启服务。',
	'Scheduled tasks: Auto update rules.': '定时任务：自动更新规则。',
	'Auto updates: Starts a cyclical update process.': '自动更新：启动循环更新任务。',
	'Running in no proxy mode, cyclical interval tasks are skipped.': '当前处于无代理模式，已跳过循环间隔任务。',
	'Clear scheduled commands.': '已清除定时任务命令。',
	'[%s] process %s error, skip this transparent proxy!': '[%s] 处理 %s 出错，跳过此透明代理！',
	'Running complete!': '启动完成！',
	'Clearing and closing related programs and cache complete.': '相关程序与缓存清理关闭完成。',

	// nftables.sh
	'Incorrect index listing method (%s), execution terminated!': '索引列举方式错误（%s），执行终止！',
	'Access Control:': '访问控制：',
	'Local': '本机',
	'[Local],': '[本机]，',
	'All': '全部',
	'All device,': '全部设备，',
	'Source iface [%s],': '来源接口 [%s]，',
	'IP range [%s],': 'IP 范围 [%s]，',
	'[%s],': '[%s]，',
	'not proxy %s port [%s]': '不代理 %s 端口 [%s]',
	'not proxy all %s': '不代理全部 %s',
	'DNS will be redirected to the dedicated DNS server [%s].': 'DNS 将重定向至专用 DNS 服务器 [%s]。',
	'Use the %s node [%s]': '使用 %s 节点 [%s]',
	'parse the traffic splitting rules[%s]-[geoip:%s] add to %s to complete.': '解析分流规则 [%s]-[geoip:%s] 并添加至 %s 完成。',
	'Add all %s nodes to %s[%s] direct connection complete.': '已将所有 %s 节点加入 %s[%s] 直连集合。',
	'Starting to load %s firewall rules...': '开始加载 %s 防火墙规则…',
	'Add direct DNS to %s: %s': '添加直连 DNS 至 %s：%s',
	'%s firewall rules load complete!': '%s 防火墙规则加载完成！',
	'Deleted %s rules.': '删除 %s 规则完成。',
	'Clear %s.': '清空 %s。',

	// socks_auto_switch.sh
	'main node': '主节点',
	'next backup node': '下一个备用节点',
	'Socks switch detection: Port [%s] try %s [%s:%s].': 'Socks 切换检测：端口 [%s] 尝试%s [%s:%s]。',
	'Socks switch detection: Port [%s] [%s:[%s]] normal, switch to this node!': 'Socks 切换检测：端口 [%s] [%s:[%s]] 正常，切换至此节点！',
	'Socks switch detection: Port [%s] [%s:[%s]] normal.': 'Socks 切换检测：端口 [%s] [%s:[%s]] 正常。',
	'Socks switch detection: Port [%s] [%s:[%s]] abnormal.': 'Socks 切换检测：端口 [%s] [%s:[%s]] 异常。',
	'Socks switch detection: Port [%s] node switch complete!': 'Socks 切换检测：端口 [%s] 节点切换完成！',
	'Socks switch detection: Port [%s] node switch failed, continue trying other nodes!': 'Socks 切换检测：端口 [%s] 节点切换失败，继续尝试其他节点！',
	'Socks switch detection: Port [%s] all nodes are unavailable or switching failed!': 'Socks 切换检测：端口 [%s] 所有节点均不可用或切换失败！',
	'Socks switch detection: Port [%s] Unknown error.': 'Socks 切换检测：端口 [%s] 未知错误。',
	'Socks switch detection: Port [%s] Unable to connect to the network. Please check if the network is working properly!': 'Socks 切换检测：端口 [%s] 无法连接网络，请检查网络是否正常！',
	'Socks switch detection: Port [%s] Primary node [%s: [%s]] is normal. Switch to the primary node!': 'Socks 切换检测：端口 [%s] 主节点 [%s: [%s]] 已恢复正常，切回主节点！',
	'Socks switch detection: Port [%s] failed to restore the primary node!': 'Socks 切换检测：端口 [%s] 恢复主节点失败！',
	'Socks switch detection: Port [%s] Number of backup nodes: %s': 'Socks 切换检测：端口 [%s] 备用节点数量：%s',

	// utils.sh
	'Log file is too long, clear it!': '日志文件过长，已清空！',
	'Unable to resolve [%s], route table addition failed!': '无法解析 [%s]，添加路由表失败！',
	'[%s] was successfully added to the routing table of interface [%s]!': '已成功将 [%s] 添加到接口 [%s] 的路由表！',
	'Adding [%s] to the [%s] routing table failed! The reason is that the [%s] gateway cannot be found.': '将 [%s] 添加到接口 [%s] 的路由表失败，原因：未找到接口 [%s] 的网关。',
	'%s does not have execute permissions and cannot be started: %s %s': '%s 没有执行权限，无法启动：%s %s',
	'%s not found, unable to start...': '未找到 %s，无法启动…'
};

if (length(ARGV) > 0) {
	let key = ARGV[0];
	let fmt = exists(TRANS, key) ? TRANS[key] : key;
	let args = slice(ARGV, 1);
	let out = fmt;

	if (length(args) > 0) {
		try {
			out = sprintf(fmt, ...args);
		} catch (e) {
			out = fmt;
		}
	}

	print(out, '\n');
}
