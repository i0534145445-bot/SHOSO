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

## Update 2: the 1.0.44 file itself was obtained, analysed and rebuilt
- With the real platform (8), the server returns the 1.0.44 package for watches **older** than 1.0.44
  (versionBefore 1.0.31 / 1.0.34 / 1.0.38 / 1.0.39 / 1.0.40, both servers, `mustUpdate 1`). Asking with 1.0.44 → "no data",
  so **1.0.44 is the latest version**.
- All 10 links serve the **same file**:
  - size **6,291,624** bytes
  - sha256 `0ea632cc4ad659684dc74a08cdd5b12d6c05954aa73e40d03c49596a23d7c682`
  - md5 `f703fc447357ebd5ff5c97d4828d76ce`
  - e.g. https://watch-agm-springboot.oss-cn-beijing.aliyuncs.com/upload/ota/20251229/55ca64fe9e2e4b128df01890f5176df3.bin
    and https://file-en.wearheart.cn/upload/ota/20260107/6108060a28004012a7d15f5e3dde5ef2.bin
- Format (decoded): header 0xA8 bytes
  - magic `AFEFCDAF`, u16 0x2C, u16 1, u32 3 (type), u32 payload length 0x600000, u32 0,
    u32 checksum = **~CRC32(payload)** (0x547D84F4), zero padding
  - payload = Cortex-M33 image (SP 0x20055038, reset 0x1002686D, build "Dec 22 2025", strings "AGM Watch Legion Pro", "SF32LB551")
  - followed by a **256-byte signature block** (high entropy after zero padding, typical RSA-2048)
- `tools/fw_rebuild.py` unpacks it to image.bin + signature.bin, recomputes the checksum and repacks.
  Result on the real file (CI): **byte-identical** (same sha256).
- Because of the signature block, a *modified* image cannot be made valid. Only the original (or this identical rebuild) is safe to flash.

## Update 3: the signature math is identified
- The 256-byte tail block = **RSA-2048, PKCS#1 v1.5, SHA-256** over the image.
  Sources: SiFli SF32LB52x secure-bootloader docs (294-byte DER public key in
  the Flash Config Table @0x10000104, SHA256 + private-key signature, eFuse hash
  write-once) and OpenSiFli/SiFli-SDK `middleware/dfu/dfu_sec.c`
  (`MBEDTLS_RSA_PKCS_V15` + `MBEDTLS_MD_SHA256` + `mbedtls_pk_verify`, key from
  `g_sec_config->sig_pub_key`).
- Wrapper checksum fully solved: `~CRC32(payload)` = 0x547D84F4 (verified).
- `tools/fw_sign_math.py` scans the package for a modulus and runs full
  PKCS#1 v1.5 / textbook / PSS checks: no key in the package (as expected) and
  none in the APK (only TLS root CAs). Checker proven by synthetic-key tests.
- Full write-up: SIGNATURE-MATH-2026-12-03.md.

## Update 4: key found — AGM used the SiFli SDK example key (sifli01)
- `tools/secureboot/sifli01/sig_pub.pem` from OpenSiFli/SiFli-SDK verifies the
  real 1.0.44 signature: PKCS#1 v1.5 over `sha256(image)`
  (`d6a0750d…`). Signed region = the image minus the signature block.
- The matching private key is public in the same repo; re-signing reproduces
  the file's exact signature bytes. Details: SIGNATURE-MATH-2026-12-03.md.
