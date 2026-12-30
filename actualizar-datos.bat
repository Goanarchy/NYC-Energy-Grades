@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Actualizando datos reales de NYC Open Data...
node tools\build-data.mjs
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo Ocurrio un error al actualizar los datos.
  pause
  exit /b %ERRORLEVEL%
)
echo.
echo Datos actualizados correctamente.
pause
