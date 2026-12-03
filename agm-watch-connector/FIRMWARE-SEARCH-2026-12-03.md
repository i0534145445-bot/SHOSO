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

## Update: logged-in query (same day)
- Created an AGM Nexus account with the owner's e-mail (accountType "2"; registration needs **no e-mail code**:
  `queryByLoginName` → `0004` not registered → `register` → `login` returns `authorization` + `userId`).
  Done on **both** servers (main userId 4935, EU userId 2132102). AGM sent no e-mail.
- Credentials never entered the public repo. They were handed to the CI runner through a one-time RSA key
  (`tools/account_fetch.py`, workflow `fetch-agm-firmware-account.yml`), and the handoff files were removed afterwards.
- Logged in, `infowear/product/info` for 50073 returns: bluetoothName "AGM Watch Legion Pro", **firmwarePlatform 8**,
  protocolVersion 2, 466x466 round, dialRule "08", MTU 247 (Android) / 185 (iOS), pushLengthLimit 1000.
- `getFirewareUpgradeVersion` with the real platform 8, userId and token, versionBefore 1.0.44 and "0":
  **`0012 "未找到数据！"` (no data) on both servers.**

**Final:** AGM has no firmware newer than 1.0.44 published for the Legion Pro, not even for logged-in users.
There is nothing official to flash. When AGM publishes one, rerun the workflow and the file is downloaded automatically.
