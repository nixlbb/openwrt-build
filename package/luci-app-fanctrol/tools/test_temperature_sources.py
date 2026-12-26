#!/usr/bin/env python3
"""Native fan backend sensor and LuCI ucode/JS interface contract."""
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
go = (ROOT / "src/main.go").read_text(encoding="utf-8")
ucode = (ROOT / "root/usr/share/rpcd/ucode/luci.fancontrol.uc").read_text(encoding="utf-8")
view_js = (ROOT / "htdocs/luci-static/resources/view/fancontrol/main.js").read_text(encoding="utf-8")

assert "const TEMP_SOURCE_IDS = [ 'cpu', 'phy', 'nvme0', 'nvme1' ];" in ucode
assert "var tempSourceKeys = ['cpu', 'phy', 'nvme0', 'nvme1'];" in view_js
for key in ("cpu", "phy", "nvme0", "nvme1"):
    assert f"'{key}'" in ucode
assert '"source_"+key+"_temp="' in go
assert '"source_"+key+"_state="' in go
assert '"source_"+key+"_present="' in go
for value in ("edgepi,e87n", "mangopi,m87k", "11280000.pcie", "11290000.pcie"):
    assert value in go
assert "sort.Slice(generic" in go and "generic[i].device < generic[j].device" in go
assert "filepath.EvalSymlinks" in go
assert not (ROOT / "root/usr/bin/fancontrol").exists()
if shutil.which("go"):
    subprocess.run(["go", "test", "./..."], cwd=ROOT / "src", check=True)
    print("PASS: native CPU/PHY/NVMe source contract (with go test)")
else:
    print("PASS: native CPU/PHY/NVMe source contract (go test skipped: go not installed)")
