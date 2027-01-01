# WAR DRONE · Windows Edition 🎯

**התאמה ל־Windows כ־`EXE` של החומרים שחולצו משני קבצי ה־Drive**
[`War_Drone_500261_arm64_split.apk`](https://drive.google.com/file/d/1-KyARUQ-yMQvX1AniYrcTLeacwKN-DQ0/view?usp=drive_link)
(26,446,391 בתים · SHA-256 `ee4f25d0…b4a44`) ו־
[`War_Drone_500261_native_arm64.zip`](https://drive.google.com/file/d/1t0AlsPQJIjbNzIJm-wuNKlGkR8LY6uZO/view)
(26,346,109 בתים · SHA-256 `0a9e7cda…3ea5e`).

---

## 1. מה הורדתי ומה חילצתי

הקובץ הוא **config split של Android App Bundle**, לא משחק שלם ולא תוכנית Windows:

| שדה | ערך (נקרא מתוך ה־AXML המקומפל) |
| --- | --- |
| חבילה | `com.miniclip.drone1` |
| versionCode | `500261` |
| split | `config.arm64_v8a` · `splitTypes=base__abi` |
| minSdkVersion | `32` |
| `hasCode` / `extractNativeLibs` | `false` / `true` |
| כניסות ב־ZIP | `33` = 31 ספריות `lib/arm64-v8a/*.so` + `AndroidManifest.xml` + `stamp-cert-sha256` |
| גודל דחוס / לאחר חילוץ | 25.2 MB / 61.7 MB |
| ארכיטקטורה | `ELF64 · EM_AARCH64 (0xB7) · ET_DYN` בלבד |
| אין בו | `classes.dex`, `resources.arsc`, `assets/bin/Data`, `global-metadata.dat`, טקסטורות, שמע, קוד מקור |

הספריות הן מנוע **Unity IL2CPP** (`libunity.so` 21.8 MB, `libil2cpp.so` 28.6 MB, `libmain.so`),
רכיבי **Firebase / Crashlytics** (12), רשת פרסום ומדידה — AppLovin, adsurge, PGL, apminsight, TT Ugen ֋(11), ו־4 ספריות תשתית.
החילוץ, פענוח המניפסט הבינארי, טביעות האצבע (MD5/SHA-256 לכל קובץ), זיהוי ה־ELF ו־build-id,
הסיווג וממצאי המחרוזות נעשים ב־[`tools/war_drone_materials.py`](../tools/war_drone_materials.py) (Python סטנדרטי בלבד):

```powershell
python tools\war_drone_materials.py --apk <נתיב>\War_Drone_500261_arm64_split.apk `
    --out war-drone-windows --extract extracted\war-drone-apk
```

ה־APK המקורי (26MB) ו־61.7MB של הספריות שחולצו **לא נכנסים ל־Git** (`.gitignore`);
מה שנשמר במאגר הוא המידע שחולץ: [`materials.json`](materials.json),
[`MATERIALS.md`](MATERIALS.md) ודוח אופליין אינטראקטיבי [`materials.html`](materials.html).

---

### הקובץ השני — ZIP של החומרים עצמם
`War_Drone_500261_native_arm64.zip` מכיל 38 כניסות: אותן **31 ספריות** תחת `native_arm64/lib/arm64-v8a/`,
`native_arm64/split_meta/AndroidManifest.xml` + `stamp-cert-sha256`, ו־`native_arm64/MANIFEST.txt`
שמצהיר 31 קבצים / 64,730,368 בתים. **הצלבה מול ה־APK: 31/31 זהים בייט לבייט** (0 שוני, 0 חסרים,
0 עודפים), וה־`MANIFEST.txt` תואם במדויק לגדלים בפועל. כלומר שני הקבצים הם שני אריזות של אותו חומר.
הנתונים המלאים ב־`materials.json` → `verification`, ו־`hashes.sha256` הוא קובץ הייחוס הקומפקטי (31 שורות).

---

## 2. למה לא פשוט „ממירים ל־EXE”

- קוד מכונה של **ARM64** בתוך קובצי **ELF** לא רץ על **Windows x64** (PE/COFF). אין המרה בינארית כזו.
- ב־IL2CPP קוד המשחק כבר עבר הידור ל־native; המטא-דאטה והנכסים נמצאים ב־base APK וב־asset splits שלא סופקו.
- אפילו עם כל החלקים, נדרש **Android VM** (כמו Google Play Games) או build רשמי של המפיץ ל־Windows.
- לכן לא הועתק שום קוד/נכס קנייני של Miniclip למאגר.

**מה כן סופק:** לאנצ'ר **Windows x64 מקורי** (`WAR-DRONE.exe`), **כלי אימות/חילוץ מקורי**
(`WAR-DRONE-EXTRACT.exe`) שעובד על ה־ZIP החדש, משחק אופליין קל שנבנה מחדש ב־Canvas 2D לפי
אוצר המילים/המכניקה של המשחק, ודוח/מציג החומרים שמבוסס על הנתונים האמיתיים משני הקבצים.

---

## 3. איך מקבלים את ה־EXE

### מסלול א׳ — CI (מומלץ, בלי להתקין כלום)
1. ב־[Actions](https://github.com/i0534145445-bot/SHOSO/actions) בחרו **Build WAR DRONE Windows EXE** → **Run workflow** (או המתינו לריצה שמופעלת אוטומטית בדחיפה לענף).
2. הורידו את הארטיפקט **`WAR-DRONE-Windows-x64`** (קובץ ZIP מוכן).
3. חלצו לתיקייה אחת והריצו **`WAR-DRONE.exe`** בלחיצה כפולה.

ה־runner של Windows מהדר את `windows/WarDroneWindows.cs` בעזרת `csc.exe` המובנה במערכת,
בודק שהפלט הוא באמת PE של AMD64 (`MZ` + `0x8664`), ואורז את כל הקבצים ל־ZIP.

### מסלול ב׳ — בנייה מקומית ב־Windows
לחצו כפול על [`windows/build-exe.bat`](windows/build-exe.bat) — או:
```cmd
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:winexe /platform:x64 ^
   /win32icon:windows\war-drone.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll ^
   /out:WAR-DRONE.exe windows\WarDroneWindows.cs
```
אין `npm install`, אין Python, אין אינטרנט, אין הרשאות admin.

---

## 4. מה עושה ה־EXE

`WAR-DRONE.exe` פותח חלון לאנצ'ר קטן (WinForms, עברית) עם שלוש פעולות:

| כפתור | פעולה |
| --- | --- |
| **שחק — משחק אופליין** | פותח `index.html` ב־Edge/Chrome app-mode (חלון נקי, בלי רשת) |
| **חומרים מה־APK** | פותח `materials.html` — דוח מלא על 33 הכניסות, 31 הספריות, ההאשים, הסיווג והמגבלות |
| **אמת / חלץ את קובץ ה־ZIP** | מפעיל את `WAR-DRONE-EXTRACT.exe` |
| **דוח מערכת** | חומרה, מקום פנוי, דפדפן ומצב הקבצים |

גם מה־CMD: `WAR-DRONE.exe --game`, `--materials`, `--info`.

### `WAR-DRONE-EXTRACT.exe` — הכלי של הקובץ החדש
חלון גרפי (או שורת פקודה) שמאמת את ה־ZIP/APK מול `hashes.sha256`: בודק SHA-256 וגודל לכל אחת
מ־31 הספריות, משווה את `MANIFEST.txt` לסכום הבתים, ומחלץ לתיקייה עם הגנה מפני zip-slip.
כותב `verification-report.txt` — הכל אופליין, בלי אינטרנט/admin/התקנה.
```
WAR-DRONE-EXTRACT.exe --verify War_Drone_500261_native_arm64.zip
WAR-DRONE-EXTRACT.exe --extract War_Drone_500261_native_arm64.zip --out C:\WarDrone\libs
WAR-DRONE-EXTRACT.exe --info
```
הלאנצ'ר קורא את `materials.json` ומציג את הנתונים האמיתיים (`com.miniclip.drone1 · 500261 · 31 ספריות AArch64 · 61.7 MB שחולצו`).
אין Edge? נופל אוטומטית לדפדפן ברירת המחדל. אפשר גם להריץ בלי ה־EXE בעזרת `run-game.bat` או לפתוח את `index.html` ישירות.

### המשחק האופליין
שלושה קבצי טקסט בלבד (~61KB): `index.html`, `style.css`, `game.js`.
תותח 25 מ\"מ עם חום וסחיפת כוונת, Hydra 70, Hellfire, EMP, 8 סוגי אויבים, 3 סוגי משימות, שדרוגים בין גלים,
רינדור 960×540 ב־Canvas 2D, פרופיל חומרה אדפטיבי, הכל `file://` בלי שרת ובלי רשת.
כפתור `▤` בפינת המשחק מקפיץ לדוח החומרים.

---

## 5. קבצים

| קובץ | תפקיד |
| --- | --- |
| `windows/WarDroneWindows.cs` | קוד המקור של הלאנצ'ר ה־Windows (C# / .NET Framework 4.x) |
| `windows/WarDroneExtract.cs` | קוד המקור של כלי האימות/חילוץ (ZIP + SHA-256 + System.IO.Compression) |
| `WAR-DRONE-EXTRACT.exe` | **נוצר ע"י CI/בנייה מקומית** – מאמת ומחלץ את ה־ZIP |
| `hashes.sha256` | 31 שורות `SHA-256 · גודל · שם` כקובץ ייחוס לכלי ה־Windows |
| `windows/build-exe.bat` | בנייה מקומית של שני ה־EXE עם `csc.exe` |
| `windows/war-drone.ico` | אייקון מקורי (נוצר ב־`tools/make_icon.py`, בלי תלויות) |
| `WAR-DRONE.exe` | **נוצר ע\"י CI/בנייה מקומית** – לא נשמר ב־Git |
| `materials.json` / `MATERIALS.md` / `materials.html` | החומרים שחולצו, מניפסט מכונה, דוח בעברית, מציג אופליין |
| `index.html` / `style.css` / `game.js` / `run-game.bat` | המשחק האופליין והרצה מהירה |
| `../tools/` | כלי החילוץ/הצלבה (`--verify-zip`), יצירת האייקון והבדיקות |
| `../extracted/native_arm64_zip/` | 34 הקבצים שחולצו מה־ZIP החדש (מחוץ ל־Git) |

בדיקות: `python3 -m unittest discover -s tools -p 'test_*.py'` (רצות גם ב־CI, כולל בדיקת עקביות מול ה־APK שסופק).
