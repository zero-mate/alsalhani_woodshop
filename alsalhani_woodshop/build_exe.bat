@echo off
cd /d "%~dp0"
echo Building AlSalhani_WoodShop.exe with Al-Salhani icon...
where python >nul 2>&1
if %errorlevel%==0 (
    set PYCMD=python
) else (
    set PYCMD=py
)
%PYCMD% -m pip install --upgrade pywebview pyinstaller
%PYCMD% -m PyInstaller --noconfirm --onefile --windowed --icon="ui/logo.ico" --name AlSalhani_WoodShop --add-data "ui;ui" app.py
echo.
echo Done! Check the dist folder for AlSalhani_WoodShop.exe
pause
