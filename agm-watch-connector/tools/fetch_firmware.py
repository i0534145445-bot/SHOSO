"""Ask the AGM Nexus servers for the official firmware of a watch and download it.

Usage:  python tools/fetch_firmware.py [deviceType] [currentVersion] [outdir]
Default: 50073 1.0.44 fw_out      (AGM Watch Legion Pro, as identified on real hardware)
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from agm_watch import cloud  # noqa: E402


def gh_notice(title, msg):
    if os.environ.get("GITHUB_ACTIONS"):
        msg = msg.replace("%", "%25").replace("\r", "").replace("\n", "%0A")
        print(f"::notice title={title}::{msg}")


def main():
    dev = sys.argv[1] if len(sys.argv) > 1 else "50073"
    ver = sys.argv[2] if len(sys.argv) > 2 else "1.0.44"
    out = sys.argv[3] if len(sys.argv) > 3 else "fw_out"
    os.makedirs(out, exist_ok=True)
    email, pw = os.environ.get("AGM_EMAIL", ""), os.environ.get("AGM_PASSWORD", "")
    if email and pw:
        rep = cloud.firmware_with_account(dev, ver, email, pw, os.environ.get("AGM_AREA", "il"))
    else:
        rep = cloud.find_firmware(dev, ver)
    found = rep.get("found")
    if found:
        url = found["versionUrl"]
        name = os.path.basename(url.split("?")[0]) or f"agm_{dev}_{found.get('versionAfter','x')}.bin"
        try:
            rep["download"] = cloud.download(url, os.path.join(out, name))
        except Exception as e:
            rep["download_error"] = repr(e)
    with open(os.path.join(out, "report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=2)
    # compact summary visible through the check-run annotations API
    summ = {"found": found, "download": rep.get("download"), "download_error": rep.get("download_error")}
    for base, s in rep["servers"].items():
        summ[base] = {k: (v if k != "product" else (v or {}).get("firmwarePlatform"))
                      for k, v in s.items()}
    txt = json.dumps(summ, ensure_ascii=False)
    if email:  # public repo: never echo the account name (secrets are masked anyway)
        txt = txt.replace(email, "<email>")
    for i in range(0, min(len(txt), 24000), 3500):
        gh_notice(f"fw-report-{i // 3500}", txt[i:i + 3500])
    print(json.dumps(rep, ensure_ascii=False, indent=2)[:20000])


if __name__ == "__main__":
    main()
