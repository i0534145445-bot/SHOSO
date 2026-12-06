# AGM Legion Pro OTA — what the signature's math actually is (2026-12-03)

Agent 02. Follow-up to "קושחה 1.0.44 הושגה ונבנתה מחדש". Answers:
"עם השגת את החתימה אז מה הבעייה?" / "אז תחשבן את המתמטיקה של החתימה".

## Package anatomy (measured)
- 6,291,624 bytes = 0xA8 wrapper header + 0x600000 payload.
- payload = image (6,291,200 bytes, Cortex-M33, XIP @0x10020000, reset 0x1002686D)
  + **256-byte high-entropy block at the end** = the signature.
- Wrapper checksum: `u32@0x14 = ~CRC32(payload)` = 0x547D84F4 — recomputed, verified.

## Layer 1 — wrapper checksum (solved, exact)
CRC-32 (zlib/ITU, poly 0x04C11DB7 reflected) over the whole payload, final XOR
0xFFFFFFFF. `tools/fw_rebuild.py` repacks the file with this rule and is
byte-identical to the original.

## Layer 2 — the 256-byte block = RSASSA-PKCS1-v1_5-SHA256, RSA-2048
Identified from the chip vendor's own documentation and SDK source:

* Official SF32LB52x secure-bootloader docs
  (https://docs.sifli.com/projects/sdk/latest/en/sf32lb52x/bootloader.html):
  - "calculate hash of encrypted data using **SHA256**, encrypt hash using
    digital signature private key to obtain digital signature"
  - **Digital Signature Public Key: 294 bytes, "RSA public key in DER format"**,
    stored in the Flash Configuration Table at offset 0x104 (flash 0x10000104).
    294 bytes is exactly the DER/SPKI size of an RSA-2048 key.
  - Keys are generated once by `tools/secureboot/genkeys.bat` →
    `sig_pri.pem` (private), `sig_pub.pem`/`sig_pub.der` (public),
    `sig_hash.bin` (public-key hash). rootkey + **public-key hash** + UID are
    programmed into eFuse **once** and cannot be changed.
* OpenSiFli/SiFli-SDK source `middleware/dfu/dfu_sec.c` (the code that runs on
  the watch) shows the exact verify calls:
  - `mbedtls_sha256_*` streaming over the image (or ctrl packet minus the
    trailing signature),
  - `mbedtls_rsa_set_padding(pk, MBEDTLS_RSA_PKCS_V15, MBEDTLS_MD_SHA256)`,
  - `mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, hash, DFU_IMG_HASH_SIZE, sig,
    DFU_SIG_SIZE)`,
  - public key read from `g_sec_config->sig_pub_key` — the flash config table,
    **not** from the image being verified.

So the math is:

```
H  = SHA-256(image)
EM = 0x00 || 0x01 || 0xFF×k || 0x00 || DigestInfo_SHA256(H)   # exactly 256 bytes
     DigestInfo prefix = 3031300d060960864801650304020105000420
S  = EM^d mod n          # AGM's private key (sig_pri.pem)
verify:  S^65537 mod n == EM
```

`n` = the 294-byte DER public key at flash 0x10000104; SHA-hash of it is in
eFuse (write-once).

## What was tested empirically (`tools/fw_sign_math.py`, run in CI on the real file)
- Whole package scanned for a modulus: 328,268 byte-filtered aligned windows,
  390 kept at entropy ≥ 7.4; DER INTEGER patterns; PEM (7 TLS root certs only —
  an early weak "PSS-shaped" hint produced one false lead, now only full checks
  count); bare hex / colon-hex / base64 key strings (none); windows right before
  the signature; byte orders BE and LE; exponents 65537/3/17 plus exponents
  found in the file; full PKCS#1 v1.5, textbook-RSA and RSA-PSS checks over
  regions {image, image without zero pad, header-without-checksum + image} ×
  {md5, sha1, sha256, sha384, sha512}.
- Result: **no public key inside the package, no completed verification** —
  exactly as the docs predict (the key lives outside this file).
- The whole AGM Nexus APK scanned the same way: only TLS root certificates
  (`assets/zh.cer`, `assets/hmsrootcas.bks`). The app does not hold the
  firmware key either.
- Strings inside the firmware image confirm the verify code exists:
  `dfu_ctrl_ctrl_header_sig_verify_ext FAIL!!!!!!!!!!!!!!`, `dfu_dec_verify`,
  `Invalid signature in boot block`, `Invalid signature in fsinfo block`,
  `context_rsa_ecb_nopadding`.
- `tests/test_fw_sign_math.py` proves the checker end-to-end against synthetic
  RSA-2048 PKCS#1 v1.5 and PSS signatures (18 tests pass).

## Conclusions — why this still cannot be forged
1. The math is fully accounted for: wrapper CRC32 + RSA-2048 PKCS#1 v1.5 over
   SHA-256. Nothing in the scheme is unknown except which exact byte range is
   hashed (image alone vs header+image), which only the public key would reveal.
2. Completing a verification needs `n` from the watch's flash config table
   (0x10000104) — not readable over BLE; AGM does not publish `sig_pub.der`.
3. Creating a signature needs `d` (`sig_pri.pem`), which exists only on the
   vendor build machine. Replacing the public key with our own does not help:
   its hash is burned into eFuse once at manufacture, and the ROM bootrom
   verifies against it.

## UPDATE — the key was found: it is the SDK's shipped example key
- Verification with **`tools/secureboot/sifli01/sig_pub.pem` from the official
  OpenSiFli/SiFli-SDK repo succeeds on the real AGM 1.0.44 file**:
  `S^65537 mod n` decodes as PKCS#1 v1.5 DigestInfo(SHA-256) whose hash is
  exactly `sha256(image)` = `d6a0750d1e9d441098b3c7186e6db403c8912903eef0e96d578cd0866e073c4a`.
- Signed region: **the image** (payload minus the 256-byte signature block).
- The matching **private key is published in the same public repo**
  (`tools/secureboot/sifli01/sig_pri.pem`): AGM used SiFli's example key pair
  instead of generating their own with `genkeys.bat`.
- Reproduction proof: re-signing the DigestInfo with that private key yields
  the file's **exact 256 signature bytes** (PKCS#1 v1.5 is deterministic).
- Consequence: creating valid signatures is now cryptographically possible;
  what remains is content correctness (boot block / fsinfo may carry their own
  signatures) and the ordinary brick risk of flashing — not the math.
- sifli02 (the SDK's second example pair) does not verify.
