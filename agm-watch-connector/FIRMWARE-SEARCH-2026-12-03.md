# Official firmware search: AGM Watch Legion Pro (deviceType 50073, FW 1.0.44), 3 Dec 2026

## How the app gets firmware (reverse engineered, AGM Nexus 3.3.0-G)
- Servers (manifest meta-data): `https://app.agmgd.com/agm_watch/` (main), `https://app-eu.wearheart.cn/zh_watch/` (foreign; currently HTTP 500)
- Request: `POST ffit/firmware/getFirewareUpgradeVersion`, body `{"data": base64(AES-128-ECB/PKCS5(json, key "wo.szzhkjyxgs.20"))}`
  json = `{deviceType, versionBefore, firmwarePlatform, userId}`; headers appId=21, av, ut, Authorization
- Reply: `{"result": base64(AES(...))}` -> `{result, msg, code, codeMsg, data{versionAfter, versionUrl, mustUpdate, remark,...}}`
- firmwarePlatform comes from `infowear/product/list`, which needs a login token (code 0021 "authorization cannot be empty").
  The firmware endpoint itself works without login.
- Implemented in `agm-watch-connector/agm_watch/cloud.py`. CI job: `.github/workflows/fetch-agm-firmware.yml`

## Result (queried from GitHub Actions, since the sandbox cannot reach the vendor)
- deviceType 50073, versionBefore 1.0.44 **and** "0" (= "give me the latest", what the app's checkFirewareUpgradeByDeviceType sends),
  firmwarePlatform "" and 0..40, 100, 101, 1001, 2001, 50073, 10005
  -> every answer: `code 0012 "未找到数据！"` (no data found)
- Text platform values (SIFLI, BES, JL, ...) -> `result -2 "system exception"`, so the field is numeric
- Independent review (smartwatchcentral.co.uk, Jan 2026) lists the Legion Pro firmware as **v1.0.44**, same as this watch.
  AGM's public download page only has phone ROMs.
- v1.0.53 exists for the **Legion 3 (W3)**: a different device. **Never flash it on a Legion Pro.**

## Conclusion
No newer official firmware is published for this watch. 1.0.44 appears to be the current release.
No firmware was created, modified or sent. Remaining unknown: a logged-in query with the real
firmwarePlatform from product/list. It is unlikely to differ, because the "0" (latest) query already returned no data.
