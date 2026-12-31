@echo off
chcp 65001 >nul
setlocal
rem Builds a real Windows x64 .exe using ONLY the compiler built into Windows 11.
rem No Node, no Python, no internet, no admin rights, no SDK download.
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo .NET Framework 4.x compiler not found on this machine.
  exit /b 1
)
set "OUT=%~dp0..\WAR-DRONE-LITE.exe"
"%CSC%" /nologo /codepage:65001 /target:winexe /optimize+ /platform:x64 /win32icon:"%~dp0war-drone-lite.ico" /r:System.Windows.Forms.dll /out:"%OUT%" "%~dp0WarDroneLite.cs"
if errorlevel 1 (
  echo Build failed.
  exit /b 1
)
echo Built: %OUT%
echo Run it, or use: WAR-DRONE-LITE.exe --info   for the hardware report.
endlocal
