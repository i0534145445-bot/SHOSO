@echo off
chcp 65001 >nul
rem WAR DRONE - LITE: no install, no admin, no internet, no build step.
rem Edge app-mode removes tab/browser chrome (a little less RAM on 6GB usable).
set "GAME=%~dp0index.html"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app="%GAME%" --window-size=1280,720 --disable-background-networking
) else (
  start "" "%GAME%"
)
