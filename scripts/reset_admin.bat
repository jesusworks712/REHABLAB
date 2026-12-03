@echo off
REM ============================================================================
REM  RehabLab - Restablecer la contrasena de un administrador (Windows)
REM ----------------------------------------------------------------------------
REM  Para cuando nadie puede entrar como admin. Lista los administradores, pide
REM  la contrasena nueva (dos veces, sin mostrarla), reactiva la cuenta y deja
REM  el cambio en la auditoria. Solo funciona en la maquina del laboratorio,
REM  porque usa la conexion a la base de datos del backend.
REM
REM  USO
REM    Doble clic, o desde una consola:  scripts\reset_admin.bat [correo]
REM ============================================================================
setlocal EnableExtensions
set "ROOT=%~dp0.."

if not exist "%ROOT%\backend\.venv\Scripts\python.exe" (
  echo [ERROR] Falta el entorno de Python en backend\.venv. Vea docs\INSTALACION.md
  pause
  exit /b 1
)

pushd "%ROOT%\backend"
".venv\Scripts\python.exe" reset_admin.py %*
set "RC=%ERRORLEVEL%"
popd
echo.
pause
exit /b %RC%
