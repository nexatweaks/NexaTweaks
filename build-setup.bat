@echo off
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Relance en administrateur...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
where node >nul 2>nul || (echo Installe Node.js LTS d'abord : https://nodejs.org & pause & exit /b 1)
set CSC_IDENTITY_AUTO_DISCOVERY=false
if exist "%LOCALAPPDATA%\electron-builder\Cache\winCodeSign" rmdir /s /q "%LOCALAPPDATA%\electron-builder\Cache\winCodeSign"
if exist dist rmdir /s /q dist
echo Installation des composants (2-5 min)...
call npm install || (pause & exit /b 1)
echo Creation de l'installateur...
powershell -NoProfile -ExecutionPolicy Bypass -Command "npm.cmd run dist 2>&1 | Tee-Object -FilePath build-log.txt"
echo.
if exist "dist\setup.exe" (
  echo ===== REUSSI : ton installateur est dist\setup.exe =====
  explorer dist
) else (
  echo ===== ECHEC : setup.exe n'a pas ete cree =====
  echo Envoie le fichier build-log.txt (dans ce dossier^) ou une capture des dernieres lignes ci-dessus.
)
pause
