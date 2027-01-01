# שכבת Windows של WAR DRONE

הקבצים כאן הם **החלק שמייצר EXE אמיתי ל־Windows** מתוך החומרים שחולצו מ־`War_Drone_500261_arm64_split.apk`.

| קובץ | מה הוא עושה |
| --- | --- |
| `WarDroneWindows.cs` | לאנצ'ר WinForms בעברית: משחק / דוח חומרים / דוח מערכת; פותח HTML מקומי ב־app-mode, קורא נתונים אמיתיים מ־`materials.json` |
| `build-exe.bat` | מהדר עם `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` → `..\WAR-DRONE.exe` |
| `WarDroneExtract.cs` | כלי Windows לאימות/חילוץ `War_Drone_500261_native_arm64.zip` מול `hashes.sha256` |
| `war-drone.ico` | אייקון 48/32/16 (נוצר ב־`tools/make_icon.py`, ללא תלויות) |

## בנייה
```cmd
windows\build-exe.bat
```
פלט: `WAR-DRONE.exe` **ו־`WAR-DRONE-EXTRACT.exe`** בתיקיית `war-drone-windows/` (לצד `index.html` ו־`materials.html`).
אין צורך ב־Node, Python, SDK, אינטרנט או הרשאות admin. .NET Framework 4.x קיים ב־Windows 10/11.

## שימוש
```
WAR-DRONE.exe               חלון הלאנצ'ר
WAR-DRONE.exe --game        המשחק האופליין ישירות
WAR-DRONE.exe --materials   דוח החומרים מה-APK
WAR-DRONE.exe --info        דוח מערכת (מעבד, דיסק, דפדפן, קבצים)

WAR-DRONE-EXTRACT.exe                      חלון אימות/חילוץ
WAR-DRONE-EXTRACT.exe --verify <zip|apk>   אימות מול hashes.sha256
WAR-DRONE-EXTRACT.exe --extract <zip> --out <dir>   אימות + חילוץ בטוח
```

## למה לאנצ'ר ולא המרה של ה-APK
ה־APK הוא config split ובו 31 ספריות `ELF AArch64` של Unity IL2CPP, בלי DEX, נכסים,
`global-metadata.dat` או קוד מקור. Windows x64 מריץ `PE/COFF x86-64`; אין אפשרות להריץ או
„לתרגם” את קוד ה־ARM. ה־EXE כאן הוא תוכנית Windows מקורית (מהודרת `x64`) שמציגה את
ההתאמה האופליין ואת כל החומרים שחולצו — בלי VM של Android ובלי העתקת קוד קנייני.
פירוט מלא: [`../MATERIALS.md`](../MATERIALS.md).
