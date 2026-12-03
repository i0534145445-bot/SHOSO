"""AGM Nexus cloud client: ask the vendor server for the OFFICIAL firmware of a watch.

Reverse engineered from AGM Nexus 3.3.0-G:
  * base URLs (AndroidManifest meta-data)
        com.zhapp.agmnexus.serverUrl        = https://app.agmgd.com/agm_watch/
        com.zhapp.agmnexus.foreignServerUrl = https://app-eu.wearheart.cn/zh_watch/
  * every request is POST, JSON body  {"data": base64(AES/ECB/PKCS5("<json>", key="wo.szzhkjyxgs.20"))}
    (mh.E / a.m in the app); responses are plain JSON {code, codeMsg, msg, result, data}
  * headers (MyRetrofitClient interceptor): content-type, appId=21, av=<app version>,
    ut=<ms timestamp>, Authorization=<login token or empty>, User-Agent
  * endpoints
        infowear/product/list                      -> data.dataList[{deviceType, firmwarePlatform, ...}]
        ffit/firmware/getFirewareUpgradeVersion    <- {deviceType, versionBefore, firmwarePlatform, userId}
                                                   -> data{versionAfter, versionUrl, mustUpdate, remark, ...}

This module only *reads* from the vendor (exactly what the phone app does) and downloads
the vendor-published file. It never modifies firmware.
"""
from __future__ import annotations

import base64
import hashlib
import json
import time
import urllib.request
from typing import Any, Dict, List, Optional

SERVERS = [
    "https://app.agmgd.com/agm_watch/",
    "https://app-eu.wearheart.cn/zh_watch/",
]
AES_KEY = b"wo.szzhkjyxgs.20"
APP_ID = "21"
APP_VERSION = "3.3.0-G"
USER_AGENT = "AGM Nexus/33 Dalvik/2.1.0 (Linux; U; Android 13)"


# ---------------------------------------------------------------- crypto
def _pkcs7(b: bytes) -> bytes:
    n = 16 - len(b) % 16
    return b + bytes([n]) * n


def _unpad(b: bytes) -> bytes:
    return b[: -b[-1]] if b and 1 <= b[-1] <= 16 else b


def aes_encrypt(plain: str) -> str:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    enc = Cipher(algorithms.AES(AES_KEY), modes.ECB()).encryptor()
    return base64.b64encode(enc.update(_pkcs7(plain.encode("utf-8"))) + enc.finalize()).decode()


def aes_decrypt(b64: str) -> str:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    dec = Cipher(algorithms.AES(AES_KEY), modes.ECB()).decryptor()
    return _unpad(dec.update(base64.b64decode(b64)) + dec.finalize()).decode("utf-8")


def wrap(params: Optional[Dict[str, Any]]) -> bytes:
    if params is None:
        return b""
    return json.dumps({"data": aes_encrypt(json.dumps(params, separators=(",", ":")))}).encode()


# ---------------------------------------------------------------- http
def post(base: str, path: str, params: Optional[Dict[str, Any]] = None,
         token: str = "", timeout: float = 30) -> Dict[str, Any]:
    req = urllib.request.Request(base + path, data=wrap(params), method="POST")
    req.add_header("content-type", "application/json")
    req.add_header("cache-control", "no-cache")
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Authorization", token)
    req.add_header("appId", APP_ID)
    req.add_header("av", APP_VERSION)
    req.add_header("ut", str(int(time.time() * 1000)))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read().decode("utf-8", "replace")
    try:
        out = json.loads(body)
    except ValueError:
        return {"_raw": body}
    # the server answers {"result": "<base64 AES>"} -> decrypt to the real envelope
    if isinstance(out, dict) and isinstance(out.get("result"), str) and len(out) == 1:
        try:
            out = json.loads(aes_decrypt(out["result"]))
        except Exception:
            pass
    # some deployments return encrypted data strings
    if isinstance(out.get("data"), str) and out["data"] and not out["data"].startswith(("{", "[")):
        try:
            out["data"] = json.loads(aes_decrypt(out["data"]))
        except Exception:
            pass
    return out


LAST_PRODUCT_RAW: Dict[str, Any] = {}


def product_list(base: str, token: str = "") -> List[Dict[str, Any]]:
    r = post(base, "infowear/product/list", None, token)
    LAST_PRODUCT_RAW.clear(); LAST_PRODUCT_RAW.update(r if isinstance(r, dict) else {"_": r})
    d = r.get("data") or {}
    if isinstance(d, list):
        return d
    return d.get("dataList", []) if isinstance(d, dict) else []


def check_firmware(base: str, device_type: str, version_before: str,
                   platform: str = "", user_id: str = "", token: str = "") -> Dict[str, Any]:
    return post(base, "ffit/firmware/getFirewareUpgradeVersion", {
        "deviceType": str(device_type),
        "versionBefore": str(version_before),
        "firmwarePlatform": platform,
        "userId": user_id,
    }, token)


def download(url: str, path: str, timeout: float = 120) -> Dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r, open(path, "wb") as f:
        data = r.read()
        f.write(data)
    return {
        "path": path, "size": len(data),
        "md5": hashlib.md5(data).hexdigest(),
        "sha256": hashlib.sha256(data).hexdigest(),
        "head_hex": data[:256].hex(),
    }


# ---------------------------------------------------------------- account (same calls as the app)
def _phone_fields(area: str) -> Dict[str, Any]:
    return {"phoneSystemType": 2, "phoneType": "Google Pixel 7", "phoneSystemVersion": "13",
            "phoneMac": "", "meid": "", "registrationArea": area}


def account_login(base: str, email: str, password: str, area: str = "il",
                  register_if_missing: bool = True) -> Dict[str, Any]:
    """queryByLoginName -> (register, accountType "2" = e-mail) -> login.
    Returns {"state", "token", "userId", ...}; the token is never logged."""
    out: Dict[str, Any] = {}
    q = post(base, "ffit/user/queryByLoginName", {"loginName": email})
    out["query"] = {k: q.get(k) for k in ("code", "codeMsg", "result")}
    if q.get("code") == "0004" and register_if_missing:  # 0004 = not registered, 0003 = exists
        body = {"loginName": email, "password": password, "accountType": "2",
                "registerTime": time.strftime("%Y-%m-%d %H:%M:%S"), **_phone_fields(area)}
        r = post(base, "ffit/user/register", body)
        out["register"] = {k: r.get(k) for k in ("code", "codeMsg", "result")}
    l = post(base, "ffit/user/login", {"loginName": email, "password": password, **_phone_fields(area)})
    out["login"] = {k: l.get(k) for k in ("code", "codeMsg", "result")}
    d = l.get("data") if isinstance(l.get("data"), dict) else {}
    out["token"] = d.get("authorization") or ""
    out["userId"] = str(d.get("userId") or "")
    out["state"] = "ok" if out["token"] else "failed"
    return out


def firmware_with_account(device_type: str, version: str, email: str, password: str,
                          area: str = "il") -> Dict[str, Any]:
    rep: Dict[str, Any] = {"deviceType": device_type, "versionBefore": version, "servers": {}}
    for base in SERVERS:
        s: Dict[str, Any] = {}
        rep["servers"][base] = s
        try:
            acc = account_login(base, email, password, area)
        except Exception as e:
            s["account_error"] = repr(e)
            continue
        tok, uid = acc.pop("token"), acc.get("userId", "")
        s["account"] = acc
        if not tok:
            continue
        platform = ""
        try:
            plist = product_list(base, tok)
            mine = [p for p in plist if str(p.get("deviceType")) == str(device_type)]
            s["products_total"] = len(plist)
            s["product"] = mine[0] if mine else None
            if mine:
                platform = str(mine[0].get("firmwarePlatform") or "")
            else:
                s["product_raw"] = json.dumps(LAST_PRODUCT_RAW, ensure_ascii=False)[:600]
        except Exception as e:
            s["product_error"] = repr(e)
        for path, body in (("infowear/product/info", {"deviceType": str(device_type)}),
                           ("infowear/product/versionInfo", {"deviceType": str(device_type),
                                                             "deviceVersion": version})):
            try:
                r = post(base, path, body, tok)
                s[path] = json.dumps(r, ensure_ascii=False)[:1500]
                d = r.get("data") if isinstance(r, dict) else None
                if isinstance(d, dict) and d.get("firmwarePlatform") and not platform:
                    platform = str(d["firmwarePlatform"])
            except Exception as e:
                s[path] = repr(e)
        s["firmwarePlatform"] = platform
        for vb in (version, "0"):
            try:
                r = check_firmware(base, device_type, vb, platform, uid, tok)
            except Exception as e:
                s[f"check_{vb}"] = repr(e)
                continue
            s[f"check_{vb}"] = r
            d = r.get("data") if isinstance(r, dict) else None
            if isinstance(d, dict) and d.get("versionUrl") and not rep.get("found"):
                rep["found"] = {"server": base, **d}
    return rep


# firmwarePlatform is numeric on the server (text values -> "system exception").
# The real value comes from infowear/product/list (needs login); without it we try a small range.
PLATFORM_GUESSES = ["8"]  # real value from logged-in product/info (Legion Pro 50073)


def VERSION_PROBES(version: str) -> List[str]:
    """The server only answers when versionBefore < published version, so probe older versions too."""
    out = [version, "0", "1.0.0", "1.0", "1", "0.0.0", "0.0.1", "V1.0.0", "v1.0.0"]
    out += [f"1.0.{i}" for i in range(1, 60)]
    out += ["1.1.0", "2.0.0"]
    seen = []
    for v in out:
        if v not in seen:
            seen.append(v)
    return seen


def find_firmware(device_type: str, version: str, log=print) -> Dict[str, Any]:
    """Query every server the app knows; returns a report dict."""
    report: Dict[str, Any] = {"deviceType": device_type, "versionBefore": version, "servers": {}}
    for base in SERVERS:
        s: Dict[str, Any] = {}
        report["servers"][base] = s
        try:
            plist = product_list(base)
            mine = [p for p in plist if str(p.get("deviceType")) == str(device_type)]
            s["products_total"] = len(plist)
            s["product_raw"] = json.dumps(LAST_PRODUCT_RAW, ensure_ascii=False)[:1500]
            s["product"] = mine[0] if mine else None
            platform = (mine[0].get("firmwarePlatform") or "") if mine else ""
            log(f"[{base}] products={len(plist)} match={bool(mine)} platform={platform!r}")
        except Exception as e:
            platform = ""
            s["product_error"] = repr(e)
            log(f"[{base}] product list failed: {e!r}")
        for extra_path, extra in (("infowear/product/info", {"deviceType": str(device_type)}),
                                  ("infowear/product/versionInfo", {"deviceType": str(device_type)})):
            try:
                r = post(base, extra_path, extra)
                s[extra_path] = json.dumps(r, ensure_ascii=False)[:800]
                d = r.get("data") if isinstance(r, dict) else None
                if isinstance(d, dict) and d.get("firmwarePlatform") and not platform:
                    platform = d["firmwarePlatform"]
            except Exception as e:
                s[extra_path] = repr(e)
        cands = [platform] if platform else []
        cands += [c for c in PLATFORM_GUESSES if c not in cands]
        for plat in cands:
            for vb in VERSION_PROBES(version):
                try:
                    r = check_firmware(base, device_type, vb, plat)
                except Exception as e:
                    s[f"check_{plat}_{vb}"] = repr(e)
                    continue
                code = r.get("code") if isinstance(r, dict) else None
                res = r.get("result") if isinstance(r, dict) else None
                s.setdefault("summary", {}).setdefault(f"{code}/{res}", []).append(f"{plat}|{vb}")
                if code not in ("0012", None) or (res not in (-2, 1)):
                    s[f"check_{plat}_{vb}"] = r
                d = r.get("data") if isinstance(r, dict) else None
                if isinstance(d, dict) and d.get("versionUrl"):
                    report.setdefault("all_found", []).append({"server": base, "probe": vb, **d})
                    if not report.get("found"):
                        report["found"] = {"server": base, "platformUsed": plat, **d}
        s["platforms_tried"] = len(cands)
    return report
