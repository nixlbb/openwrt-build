#!/usr/bin/env python3
"""Static release and single-implementation contract."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
makefile = (ROOT / "Makefile").read_text(encoding="utf-8")
ucode = (ROOT / "root/usr/share/rpcd/ucode/luci.fancontrol.uc").read_text(encoding="utf-8")
view_js = (ROOT / "htdocs/luci-static/resources/view/fancontrol/main.js").read_text(encoding="utf-8")
go = (ROOT / "src/main.go").read_text(encoding="utf-8")

assert "PKG_VERSION:=3.2.14" in makefile and "PKG_RELEASE:=13" in makefile
assert "DEPENDS:=$(GO_ARCH_DEPENDS) +luci-base +rpcd-mod-ucode +kmod-hwmon-pwmfan" in makefile
assert "golang-package.mk" in makefile and "GoBinPackage,luci-app-fanctrol" in makefile
assert not (ROOT / "luasrc").exists()
assert not (ROOT / "root/usr/bin/fancontrol").exists()
assert not (ROOT / "src/fancontrol.c").exists()
for key in ("temperature", "speed", "state", "error", "sample_uptime", "control_source", "selected_sources"):
    assert f'"{key}=' in go or f'fmt.Sprintf("{key}=' in go
assert "function notify_daemon()" in ucode
assert "/usr/bin/fancontrol" in ucode
assert "snapshot_fresh" in ucode and "snapshotFresh" in view_js
assert "startStatusPolling();" in view_js
print("PASS: release 3.2.14-13 has one native backend and matching ucode/JS contract")
