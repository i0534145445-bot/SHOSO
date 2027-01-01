# קובץ ה־Drive → חילוץ חומרים → EXE ל־Windows

**בקשה:** [קובץ ב־Drive](https://drive.google.com/file/d/1-KyARUQ-yMQvX1AniYrcTLeacwKN-DQ0/view?usp=drive_link) → חילוץ החומרים → התאמה ל־Windows כ־`EXE`.

## תוצאה בקצרה
| שלב | מה נעשה | איפה |
| --- | --- | --- |
| הורדה | `War_Drone_500261_arm64_split.apk`, 26,446,391 בתים (MD5 תואם ל־Drive) | `google_drive/` (מחוץ ל־Git) |
| חילוץ | 33 כניסות: 31 ספריות `arm64-v8a`, מניפסט בינארי, `stamp-cert-sha256` → 61.7 MB | `extracted/war-drone-apk/` (מחוץ ל־Git) |
| ניתוח | פענוח AXML (`com.miniclip.drone1`, `500261`, `config.arm64_v8a`), MD5/SHA-256 לכל קובץ, ELF + build-id, סיווג SDK, ממצאי מחרוזות | [`tools/war_drone_materials.py`](tools/war_drone_materials.py), [`war-drone-windows/materials.json`](war-drone-windows/materials.json) |
| דוחות | דוח בעברית + מציג HTML אופליין | [`MATERIALS.md`](war-drone-windows/MATERIALS.md), [`materials.html`](war-drone-windows/materials.html) |
| התאמה ל־Windows | לאנצ'ר `x64` מקורי + משחק Canvas אופליין שנבנה מחדש | [`war-drone-windows/windows/WarDroneWindows.cs`](war-drone-windows/windows/WarDroneWindows.cs) |
| יצירת ה־EXE | `windows/build-exe.bat` מקומית, או GitHub Actions על `windows-latest` | [`.github/workflows/war-drone-windows.yml`](.github/workflows/war-drone-windows.yml) |
| הורדה מוכנה | ארטיפקט **`WAR-DRONE-Windows-x64`** בעמוד ה־Actions (ZIP עם `WAR-DRONE.exe`) | [Actions](https://github.com/i0534145445-bot/SHOSO/actions) |

📄 מדריך מלא: **[`war-drone-windows/README.md`](war-drone-windows/README.md)**.

> **חשוב:** הקובץ הוא split של Android (Unity IL2CPP ב־ARM64), בלי DEX, נכסים, מטא-דאטה או קוד מקור.
> אי אפשר להמיר אותו ישירות לתוכנית Windows; ההתאמה כאן היא EXE מקורי ל־Windows שמריץ גרסה אופליין
> שנבנתה מחדש ומציגה את כל החומרים האמיתיים שחולצו. הרצת המקור עצמו דורשת VM של Android או build רשמי.
