# התאמה ל־Windows 11 Pro (64-bit, build 26300)

אחרי שהורדנו את **המקור** (ראו [`SOURCE-NOTES.md`](SOURCE-NOTES.md)), בנינו שכבת Windows אמיתית סביב
המנוע הקל: קובץ `.exe` מקורי ל־x64, סקריפט בנייה שמשתמש רק במה שכבר יש במערכת, ובודק תאימות
שמדפיס בדיוק איפה המתקין המקורי נופל מול המחשב שלך.

| קובץ | מה עושה |
| --- | --- |
| `WAR-DRONE-LITE.cs` → `WAR-DRONE-LITE.exe` | Launcher מקורי (C# / .NET Framework 4.x של Windows 11), פותח את `index.html` ב־Edge app-mode עם דגלי חומרה |
| `build-windows.bat` | מקמפל את ה־EXE עם `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` — בלי SDK, בלי NuGet, בלי אינטרנט |
| `check-compatibility.ps1` | דוח Windows/CPU/RAM/GPU/דיסק/וירטואליזציה מול דרישות Google Play Games |
| `war-drone-lite.ico` | אייקון מקורי של הפרויקט (לא הסמל של Google) |
| `original-metadata/installer-tag.json` | המטא־דאטה שחולץ מה־tag של המתקין המקורי |
| `original-metadata/war-drone-installer.ico` | האייקון הגנרי של Google Play Games, כ־reference בלבד |

## דרך 1 — ZIP מוכן (הכי פשוט)
מה־Actions של הענף, הורד את הארטיפקט **`WAR-DRONE-LITE-Windows-x64`**. הוא מכיל:
`WAR-DRONE-LITE.exe`, `index.html`, `style.css`, `game.js`, `run-game.bat` ו־`README.md` באותה תיקייה.
חלץ (כמה עשרות KB) והרץ את `WAR-DRONE-LITE.exe`. אין התקנה, אין הרשאות admin, אין שינוי ב־Registry.

`WAR-DRONE-LITE.exe --info` מציג חלון עם גרסת ה־OS, מספר ליבות, מקום פנוי ודפדפן שבו נעשה שימוש.

## דרך 2 — בנייה מקומית על המחשב שלך (אפס הורדות)
```
cd war-drone-lite\windows
build-windows.bat
```
ה־EXE ייווצר ב־`war-drone-lite\WAR-DRONE-LITE.exe`, לצד קבצי המשחק. אפשר גם להריץ
`run-game.bat` שעושה את אותה פעולה בלי קימפול.

## דרך 3 — בדיקת התאימות
```
powershell -ExecutionPolicy Bypass -File war-drone-lite\windows\check-compatibility.ps1
```
הדוח משווה לדרישות הרשמיות: 4 ליבות פיזיות, 10GB פנויים, 8GB RAM + VM, וירטואליזציה פעילה, חיבור קבוע,
ומולן מציג את הגרסה המותאמת (`Canvas 2D · 960×540 · DPR 1 · 60Hz · ~60KB`).

## מה ה־EXE עושה (ולמה זה מותאם דווקא לחומרה הזאת)
- מוצא את `index.html` לצידו (או בתיקיית האב), בודק את Edge ואז Chrome, ובורר לדפדפן ברירת המחדל אם אין.
- מעביר ל־Chromium:
  - `--app=file:///...` — חלון אפליקציה בלי סרגל כתובת/טאבים (פחות תהליכים ופחות RAM מול 5,966MB זמינים).
  - `--force-device-scale-factor=1` — מונע DPR>1, שומר על רינדור 960×540 במסך 1920×1080@60Hz.
  - `--disable-background-networking`, `--disable-features=Translate,MediaRouter,OptimizationHints,...`,
    `--no-first-run`, `--no-default-browser-check` — מוריד עבודת רקע מה־2 ליבות ואוסר בקשות רשת מיותרות.
  - `--window-size=1000,600` — חלון קטן וקל במקום מסך מלא כבד; `F11` במשחק למסך מלא אם רוצים.
- **לא** עושה: התקנה, כתיבה ל־Registry, יצירת VM, הורדת רכיבים, הרצת שירות ברקע, שליחת טלמטריה.
  גם אין בו `WebBrowser`/`WebView2` שדורש runtime נוסף — רק `Process.Start` ו־`MessageBox`.

ה־EXE עצמו קטן מ־20KB ודורש רק את .NET Framework 4.x שמותקן כחלק מ־Windows 11 (גרסה 4.8 ב־build 26300).
הוא לא מגיע עם שום נכס של Miniclip או Google; כל הגרפיקה והצליל במשחק נוצרים בקוד.
