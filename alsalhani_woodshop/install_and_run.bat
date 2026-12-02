@echo off
cd /d "%~dp0"
echo Installing pywebview and starting Al-Salhani WoodShop...
where python >nul 2>&1
if %errorlevel%==0 (
    set PYCMD=python
) else (
    set PYCMD=py
)
%PYCMD% -m pip install -r requirements.txt
%PYCMD% app.py
pause
