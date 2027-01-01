@echo off
chcp 65001 >nul
setlocal
rem ===========================================================================
rem  WAR DRONE · Windows Edition - builds a genuine Windows x64 .exe
rem  Uses ONLY the .NET Framework 4.x compiler already inside Windows 10/11.
rem  No Node, no Python, no internet, no admin rights, no SDK download.
rem ===========================================================================
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo [ERROR] .NET Framework 4.x compiler (csc.exe) not found.
  exit /b 1
)
set "OUT=%~dp0..\WAR-DRONE.exe"
"%CSC%" /nologo /codepage:65001 /target:winexe /optimize+ /platform:x64 ^
        /win32icon:"%~dp0war-drone.ico" ^
        /r:System.Windows.Forms.dll /r:System.Drawing.dll ^
        /out:"%OUT%" "%~dp0WarDroneWindows.cs"
if errorlevel 1 (
  echo [ERROR] Build failed.
  exit /b 1
)
set "TOOL=%~dp0..\WAR-DRONE-EXTRACT.exe"
"%CSC%" /nologo /codepage:65001 /target:winexe /optimize+ /platform:x64 ^
        /win32icon:"%~dp0war-drone.ico" ^
        /r:System.Windows.Forms.dll /r:System.Drawing.dll ^
        /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll ^
        /out:"%TOOL%" "%~dp0WarDroneExtract.cs"
if errorlevel 1 (
  echo [ERROR] Verifier build failed.
  exit /b 1
)
echo Built: %OUT%
echo Built: %TOOL%
echo.
echo   Double-click WAR-DRONE.exe         - launcher (game / materials / verifier / system)
echo   WAR-DRONE.exe --game               - open the game directly
echo   WAR-DRONE.exe --materials          - open the APK materials report
echo   WAR-DRONE.exe --info               - hardware/system report
echo   WAR-DRONE-EXTRACT.exe              - verify and extract the native_arm64 ZIP
echo   WAR-DRONE-EXTRACT.exe --verify ^<zip^>   - verify from the command line
endlocal
