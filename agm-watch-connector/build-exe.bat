@echo off
REM Builds a single AGM-Watch-Connector.exe (no Python needed on the target PC)
cd /d "%~dp0"
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
%PY% -m pip install -r requirements.txt pyinstaller || (pause & exit /b 1)
%PY% -m PyInstaller --onefile --console --name AGM-Watch-Connector ^
  --add-data "agm_protos.desc;." --collect-submodules bleak --collect-submodules winrt ^
  agm_connector.py || (pause & exit /b 1)
echo.
echo Done: dist\AGM-Watch-Connector.exe
pause
