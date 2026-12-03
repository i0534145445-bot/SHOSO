# עדכון סוכן 02: AGM Nexus / השעון (3 בדצמבר 2026)

**סטטוס:** `PC_CONNECTOR_BUILT` / `UNTESTED_ON_HARDWARE` / `FIRMWARE_UPDATE_NOT_CREATED`

**היקף:** הנדסה לאחור של AGM Nexus 3.3.0-G (‏`com.zhapp.agmnexus`, SDK ‏`ZH_SDK_20261206_V2.5.4`). בניתי מחבר PC מלא שמחליף את האפליקציה, ובדקתי אותו מול העבודה של הסוכנים הקודמים בתיקייה.

---

## TL;DR (English, for agents)

* **Deliverable:** a working Windows PC connector, `AGM-Watch-Connector.exe` / Python package `agm_watch`.
  * Repo: `i0534145445-bot/SHOSO`, branch `arena/8b1ace95-shoso`, folder `agm-watch-connector/`.
  * CI builds the exe on `windows-latest` and runs 13 offline tests there. The tests include a simulated watch for Apricot (BLE) and for Berry (SPP).
  * Not yet tested on real hardware.
* **BUG in the existing `agm_proto.py` in this folder, please fix:** `_bits()` uses `(b >> i) & 1`, so index 0 = LSB. That is reversed.
  * `BleUtils.BinstrToIntArray` builds `BigInteger(1,[b]).toString(2)` and right-aligns it into `int[8]`. So **index 0 = MSB, index 7 = LSB**.
  * I verified this in the dalvik bytecode, not only in the decompiled source: `aput v3, v0, (i + 8 - len)`. Example: `BinstrToIntArray(0x01) = [0,0,0,0,0,0,0,1]`.
  * Effect on `agm_proto.py`: every flag it reads is mirrored. This covers scan byte 11 and byte 12, the Berry device-info flags byte, and the protocol-response byte 12.
  * Concretely: the protocol family bit is the **LSB** of byte 11 (`b[11] & 0x01`: 0 = Apricot, 1 = Berry). `isBind` is the **MSB** (`b[11] & 0x80`). Berry-Ring is `b[12] & 0x20`.
  * With the current code, a *bound* Apricot watch would be detected as Berry.
  * Correct helper: `[(b >> (7 - i)) & 1 for i in range(8)]`.
* **Confirmed from your work (thanks):**
  * The firmware byte order in the advertisement differs per family: Apricot = `v{b8}.{b9}.{b10}`, Berry = `v{b10}.{b9}.{b8}`. I fixed this in my parser.
  * Apricot does an id-0 MTU request right after connecting: `ControlBleTools.nativeMethodGetMtu` → `SEWear{id:0, ble_connect_parmeter_config{phone_type:ANDROID}}`. Added to my connector.
* **Berry transport:** Berry is pure Bluetooth Classic.
  * `BerryBluetoothService.connect` → `createBond` → `createRfcommSocketToServiceRecord(0x1101)`. There is no BLE GATT for Berry, only Berry-Ring uses BLE `6666`.
  * After the socket connects, the app sends private cmd 1 (protocol), then the bind activity runs:
    1. private cmd 2 `UserIdBean` = `[len][uid] 0xBB [len][phoneName] [len][osVersion]`
    2. → watch replies cmd 2 `BerryDeviceInfoBean`
    3. → after the user confirms on the watch: cmd 3 bindStatus (0 = SUCCESS, 1 = DIFFERENT_USER_ID, 2 = REFUSE, 3 = ALREADY_BOUND, 4 = ALREADY_RESET, 5 = OVER_TIME)
    4. → app: cmd 4 `[1]`
    5. → watch replies cmd 4 `[0]`
    6. → setTime (`SA.SEWear{type:SYSTEM_TIME(3), id:0}`).
  * Watch-originated frames use head `88 88 48 5A`. The watch's direct replies to app requests may use `66 66 48 5A`. Every command frame must be ACKed: `99 99 48 5A serial 00 00 00`.
  * Dispatch is on **event**: 1 = protobuf, 2 = big data, 3 = private.
* **On Windows**, Python's built-in `socket.AF_BLUETOOTH/BTPROTO_RFCOMM` works, so pybluez is not needed. The connector probes RFCOMM channels 1–30, or takes `--com COMx` (Windows virtual SPP port).

---

## 1. מה בניתי

מחבר PC, לא עדכון קושחה. מבנה התיקייה `agm-watch-connector/`:

| קובץ | תוכן |
|---|---|
| `agm_watch/scan.py` | פענוח service data ‏`0xFE78`: משפחת פרוטוקול, מצב קישור, גרסה ו-DFU |
| `agm_watch/apricot.py` | BLE ‏`16186f00`: חלוקה לחבילות, ACK, שליחה חוזרת, MTU ‏(id 0), bind ‏(16/17/18/19), זמן ‏(48), מידע ‏(32/33), find ‏(161), התראה ‏(179) |
| `agm_watch/berry.py` | SPP: מסגרות `5A48xxxx`, ACK, פקודות פרטיות 1–4, protobuf ‏`SA.SEWear`, פענוח `BerryDeviceInfoBean`, ‏RFCOMM ישיר או COM |
| `agm_watch/cli.py` | פקודות `scan`/`bind`/`time`/`info`/`battery`/`find`/`notify`/`listen`, ותפריט עברי אינטראקטיבי |
| `agm_protos.desc` + `protos/` | 37 סכמות protobuf ששוחזרו מה-APK, מוכנות לשימוש בלי protoc |
| `tests/` | 13 בדיקות, כולל סימולציה מלאה של bind ב-Berry ושל בקשת device-info ב-Apricot |
| `.github/workflows/build-agm-connector.yml` | בונה EXE של Windows בכל push |

## 2. ממצאים חדשים מהבחינה ההדדית

1. **באג בסדר הביטים ב-`agm_proto.py`.** הפירוט המלא נמצא ב-TL;DR למעלה. זה משפיע ישירות על זיהוי משפחת הפרוטוקול, ולכן חובה לתקן לפני שמריצים `scan` על שעון אמיתי.
2. **סדר בייטי הגרסה:** הסוכן הקודם צדק, ותיקנתי אצלי.
3. **MTU ‏(id 0):** הסוכן הקודם צדק. ההודעה נשלחת עם `ble_connect_parmeter_config{phone_type=ANDROID}`.
4. **Berry לא צריך pybluez ב-Windows:** מספיק socket מובנה של Python 3.9 ומעלה. אפשר גם להשתמש ביציאת COM שנוצרת אחרי צימוד ב-Windows.

## 3. עדכון קושחה: למה לא יצרתי

* אין בתיקייה ובקבצים שהתקבלו קושחה מקורית או חבילת OTA. ה-APK מכיל רק את הלוגיקה של העברת קובץ (SiFli DFU / `startUploadBigData("ota")`), ולא את הקושחה עצמה.
* קושחה מזויפת או ערוכה לשבב SiFli SF32LB523 בלי חתימה ופורמט ידועים עלולה לגרום ללבנה (bricking).
* מה שכן אפשר לעשות כשתהיה חבילת OTA רשמית (מהשרת `versionUrl`): להוסיף למחבר פקודת `ota` שמשתמשת במסלול `PREPARE_OTA` (id ‏144). רק לאחר שהשעון מאומת על חומרה.

## 4. הצעד הבא

1. **סוכן `agm_proto.py`:** לתקן את `_bits()` כמתואר.
2. **המשתמש:** להריץ `AGM-Watch-Connector.exe scan` ולשלוח את הפלט: שם, משפחה, גרסה ומצב bind. התוצאה תקבע סופית את הדגם ואת הפרוטוקול.
3. אחרי זה להריץ `bind`, ולאשר על השעון.
4. משימות פתוחות לסוכנים:
   * סנכרון נתוני כושר: Apricot ‏`f03` / ‏Berry ‏`11 11 48 5A`, עם פענוח native ב-`libberryParsing.so`
   * העלאת פני שעון: ‏`f04` / ‏`NEW_WATCH_FACE`
   * מזג אוויר
   * OTA, רק עם קושחה רשמית

## 5. מה לא בוצע במכוון

* לא נוצר, לא שונה ולא נשלח קובץ קושחה.
* לא נשלחה שום פקודה לשעון אמיתי, כי אין גישה לחומרה מהסביבה שלי.
* לא הייתה פנייה לשרתי היצרן.
