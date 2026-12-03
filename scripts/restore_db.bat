@echo off
REM ============================================================================
REM  RehabLab - Restaurar la base de datos desde un backup (Windows)
REM ----------------------------------------------------------------------------
REM  USO
REM    scripts\restore_db.bat backups\rehablab_backup_2026-12-02_0800.sql
REM    (o arrastre el archivo .sql sobre este script)
REM
REM  QUE HACE
REM    1. Pide confirmacion: REEMPLAZA todos los datos actuales.
REM    2. Saca antes un backup de seguridad del estado actual (backup_db.bat).
REM    3. Carga el archivo con psql; se detiene ante el primer error.
REM
REM  ANTES DE RESTAURAR
REM    Detenga RehabLab (scripts\stop_rehablab.bat) para que nadie registre
REM    datos durante la restauracion. Al terminar, vuelva a iniciarlo.
REM
REM  La contrasena se toma de %APPDATA%\postgresql\pgpass.conf o de PGPASSWORD
REM  (vea las instrucciones en backup_db.bat).
REM ============================================================================
setlocal EnableExtensions

set "PG_BIN=C:\Program Files\PostgreSQL\18\bin"
set "DB_HOST=localhost"
set "DB_PORT=5432"
set "DB_NAME=vitalab_db"
set "DB_USER=vitalab"
if not exist "%APPDATA%\postgresql\pgpass.conf" if not defined PGPASSWORD set "PGPASSWORD=vitalab_dev"

if "%~1"=="" (
  echo Uso: %~nx0 ruta\al\rehablab_backup_AAAA-MM-DD_HHMM.sql
  echo.
  echo Backups disponibles:
  dir /b /o-d "%~dp0..\backups\rehablab_backup_*.sql" 2>nul
  exit /b 1
)
if not exist "%~1" (
  echo [ERROR] No existe el archivo "%~1"
  exit /b 1
)

echo.
echo  ATENCION: se van a REEMPLAZAR todos los datos de %DB_NAME%
echo  con el contenido de: %~nx1
echo.
set /p "OK=Escriba SI para continuar: "
if /i not "%OK%"=="SI" (
  echo Cancelado.
  exit /b 1
)

echo.
echo [1/2] Copia de seguridad del estado actual...
call "%~dp0backup_db.bat"
if errorlevel 1 (
  echo [ERROR] No se pudo sacar el backup de seguridad. No se restauro nada.
  exit /b 1
)

echo.
echo [2/2] Restaurando %~nx1 ...
REM Las extensiones no van en el backup (son de postgres): se crean si faltan
"%PG_BIN%\psql.exe" -h %DB_HOST% -p %DB_PORT% -U %DB_USER% -d %DB_NAME% --no-password ^
  -v ON_ERROR_STOP=1 --single-transaction -q ^
  -c "CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\"; CREATE EXTENSION IF NOT EXISTS pgcrypto;" ^
  -f "%~1"
if errorlevel 1 (
  echo.
  echo [ERROR] La restauracion fallo y se deshizo: la base quedo como estaba.
  exit /b 1
)

echo.
echo Restauracion completa. Inicie RehabLab con scripts\start_rehablab.bat
endlocal
exit /b 0
