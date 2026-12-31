# המקור — מה הורדתי, מה חילצתי, ומה אי אפשר להוריד

## 1. הורדה
הקובץ המקורי מה־Drive הורד ל־workspace (`google_drive/Install-War Drone_ 3D Shooting Games-GooglePlayGames.exe`,
39,977,576 בתים). התיקייה מנועה מ־Git (`/.gitignore`) כדי לא להכניס קובץ בינארי של 40MB למאגר.

## 2. מה שהקובץ באמת מכיל (בדיקת PE)
| ממצא | ערך |
| --- | --- |
| ארכיטקטורה | `IMAGE_FILE_MACHINE_AMD64` (x64), .NET / WPF עם `COM_DESCRIPTOR` |
| גרסה (RT_VERSION) | Google Play Games Installer `26.11.1004.0`, `ProdBrandedInstaller.exe`, Google LLC |
| סקציות | `.text` ~9.6MB (הרכבות Costura דחוסות), `.rsrc` 72KB, **overlay ~30.3MB** |
| Overlay | ארכיון Omaha: מתחיל ב־`UpdaterSetup.exe`, כולל רכיבי Battlestar / crosvm (ה־VM של Android) |
| Tag | `Gact2.0Omaha` באופסט 39,967,470 — protobuf ב־base64 עם פרטי המשחק |

ה־**tag** פוענח ל־`original-metadata/installer-tag.json`: שם המשחק, `com.miniclip.drone1`, ערוץ `beta`,
קמפיין `organic-apps-details-windows`, קישור `googleplaygames://deeplink/details?...`, וכתובות כרטיס/אייקון
הרשמיות ב־`gstatic.com` וב־`googleusercontent.com`. מה־`.rsrc` חולצו גם 5 גדלי אייקון
(`war-drone-installer.ico`) — זהו אייקון ה־gamepad הגנרי של Google Play Games, **לא** אייקון המשחק.

## 3. למה אי אפשר "להוריד את המקור" במובן של קוד המשחק
- המשחק עצמו (`com.miniclip.drone1`, גרסה 500261) מופץ כ־**XAPK של ~165MB** דרך Google Play / מראות צד־שלישי,
  בארכיטקטורת **arm64-v8a**, עם קוד **Unity IL2CPP** מקומפל מראש (ספריות native ל־ARM) ונכסים קנייניים.
- לקובץ הזה אין קוד מקור ציבורי, והמאגרים בשם "War-Drone-APK" ב־GitHub הם דפי README עם קישורים בלבד.
- בסביבת העבודה מותרים רק `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`,
  `pypi.org`, `files.pythonhosted.org` — אתרי ה־APK אינם נגישים להורדה.
- גם אילו ה־XAPK היה זמין, ספריות ARM64 של IL2CPP **אינן רצות על Windows x64** בלי VM/emulator — בדיוק מה
  ש־Google Play Games עושה, ובדיוק מה שה־Athlon Silver 7120U הדו־ליבתי עם ~6GB זמין לא יכול להריץ.
- שכפול קוד/נכסים קנייניים של Miniclip לתוך מאגר ציבורי אינו חוקי, ולכן לא נעשה.

## 4. מה כן עשינו ("התאמה לווינדוס")
במקום לנסות להעתיק את המשחק, **המקור שימש כ־reference**: שם המשחק, מזהה החבילה, אוצר המילים של הנשקים
(25mm Gatling / Hydra 70 / Hellfire), מנגנוני חום/תחמושת/סחיפה, סוגי האויבים וסוגי המשימות — כולם נלקחו
מהתיאור הרשמי ומה־tag, ומומשו מחדש במנוע Canvas 2D מקומי. מעל זה נבנתה שכבת Windows אמיתית:

- `WAR-DRONE-LITE.exe` — launcher x64 מקורי (C# / .NET Framework 4.x שכבר מותקן ב־Windows 11), בלי הרשאות admin,
  בלי התקנה, בלי רשת, בלי VM. מפעיל את `index.html` ב־Edge app-mode עם דגלי חומרה.
- `build-windows.bat` — בונה את ה־EXE מקומית עם `csc.exe` המובנה במערכת (אפס הורדות).
- `check-compatibility.ps1` — דוח חומרה/מערכת שמראה מול דרישות המקור למה הגרסה הזאת מתאימה ל־Windows 11 Pro build 26300.
- `war-drone-lite.ico` — אייקון מקורי שלנו (לא הסמל של Google).
- workflow ב־`windows-latest` שמקמפל את ה־EXE ואורז ZIP מוכן להורדה.

השוואת הדרישות ופירוט ההתאמה: [`../README.md`](../README.md) ו־[`README.md`](README.md).
