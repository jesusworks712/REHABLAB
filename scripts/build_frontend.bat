@echo off
REM Compila el frontend de RehabLab para producción.
REM Ejecutar después de cada cambio en el frontend.
REM El resultado queda en frontend\dist\ y start_rehablab.bat lo detecta automáticamente.

setlocal
set "ROOT=%~dp0.."

echo.
echo   Compilando el frontend de RehabLab...
echo.

cd /d "%ROOT%\frontend"
call npm run build
if errorlevel 1 (
  echo.
  echo   [ERROR] La compilación falló. Revise los errores arriba.
  goto :end
)

echo.
echo   [OK] Build listo en frontend\dist\
echo   Al iniciar con start_rehablab.bat se usará automáticamente.

:end
endlocal
