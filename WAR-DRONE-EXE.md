# קובצי ה־Drive → חילוץ חומרים → EXE ל־Windows

**בקשה:** [קובץ ראשון ב־Drive](https://drive.google.com/file/d/1-KyARUQ-yMQvX1AniYrcTLeacwKN-DQ0/view?usp=drive_link) ו־[קובץ שני](https://drive.google.com/file/d/1t0AlsPQJIjbNzIJm-wuNKlGkR8LY6uZO/view) → חילוץ החומרים → התאמה ל־Windows כ־`EXE`.

## תוצאה בקצרה
| שלב | מה נעשה | איפה |
| --- | --- | --- |
| הורדה ① | `War_Drone_500261_arm64_split.apk`, 26,446,391 בתים | `google_drive/` (מחוץ ל־Git) |
| הורדה ② | `War_Drone_500261_native_arm64.zip`, 26,346,109 בתים | `google_drive/` (מחוץ ל־Git) |
| חילוץ ① | 33 כניסות → 31 ספריות `arm64-v8a` + מניפסט + stamp (61.7 MB) | `extracted/war-drone-apk/` |
| חילוץ ② | 38 כניסות → אותן 31 ספריות + `MANIFEST.txt` + `split_meta` (34 קבצים) | `extracted/native_arm64_zip/` |
| הצלבה | **31/31 ספריות זהות בייט לבייט**; `MANIFEST.txt` (31 קבצים / 64,730,368 בתים) תואם במדויק | `materials.json → verification` |
| ניתוח | פענוח AXML (`com.miniclip.drone1`, `500261`, `config.arm64_v8a`), MD5/SHA-256 לכל קובץ, ELF + build-id, סיווג SDK, ממצאי מחרוזות | [`tools/war_drone_materials.py`](tools/war_drone_materials.py) |
| דוחות | `MATERIALS.md`, `materials.html` (אופליין), `materials.json`, `hashes.sha256` | [`war-drone-windows/`](war-drone-windows/) |
| התאמה ל־Windows | `WAR-DRONE.exe` (לאנצ'ר + משחק אופליין) ו־**`WAR-DRONE-EXTRACT.exe`** (אימות/חילוץ ה־ZIP) | [`windows/`](war-drone-windows/windows/) |
| יצירת ה־EXE | `windows/build-exe.bat` מקומית, או GitHub Actions על `windows-latest` | [`.github/workflows/war-drone-windows.yml`](.github/workflows/war-drone-windows.yml) |
| הורדה מוכנה | שני ה־EXE בענף + ארטיפקט **`WAR-DRONE-Windows-x64`** (ZIP מלא) | [Actions](https://github.com/i0534145445-bot/SHOSO/actions) |

📄 מדריך מלא: **[`war-drone-windows/README.md`](war-drone-windows/README.md)**.

### הכלי של הקובץ השני
`WAR-DRONE-EXTRACT.exe` הוא תוכנית Windows x64 מקורית (C# / `csc.exe` המובנה) שקוראת את ה־ZIP,
בודקת SHA-256 וגודל לכל ספרייה מול `hashes.sha256`, מאמתת את `MANIFEST.txt`, כותבת
`verification-report.txt` ומחלצת לתיקייה עם הגנת zip-slip — אופליין, בלי אינטרנט/admin.

> **חשוב:** שני הקבצים הם חבילות split/חילוץ של Android (Unity IL2CPP ב־ARM64), בלי DEX, נכסים,
> מטא-דאטה או קוד מקור. אי אפשר להמיר אותם ישירות לתוכנית Windows; ההתאמה כאן היא EXE מקורי
> ל־Windows שמריץ גרסה אופליין שנבנתה מחדש, מאמת/מחלץ את החומרים ומציג את כל הממצאים.
> הרצת המקור עצמו דורשת VM של Android או build רשמי.
