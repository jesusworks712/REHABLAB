@echo off
REM ============================================================================
REM  RehabLab - Estado de las migraciones de la base de datos (solo lectura)
REM ----------------------------------------------------------------------------
REM  Muestra cuales migraciones de database\migrations ya estan aplicadas y cuales
REM  FALTAN. Uselo antes de actualizar el sistema (ver docs\INSTALACION.md).
REM  No cambia nada en la base.
REM
REM  USO:  doble clic, o desde una consola:  scripts\estado_migraciones.bat
REM  CONTRASENA: igual que backup_db.bat (pgpass.conf o PGPASSWORD).
REM ============================================================================
setlocal EnableExtensions
set "PG_BIN=C:\Program Files\PostgreSQL\18\bin"
set "DB_HOST=localhost"
set "DB_PORT=5432"
set "DB_NAME=vitalab_db"
set "DB_USER=vitalab"
if not exist "%APPDATA%\postgresql\pgpass.conf" if not defined PGPASSWORD set "PGPASSWORD=vitalab_dev"

if not exist "%PG_BIN%\psql.exe" (
  echo [ERROR] No se encontro "%PG_BIN%\psql.exe". Ajuste PG_BIN en este archivo.
  pause
  exit /b 1
)
"%PG_BIN%\psql.exe" -h %DB_HOST% -p %DB_PORT% -U %DB_USER% -d %DB_NAME% --no-password -f "%~dp0..\database\estado_migraciones.sql"
if errorlevel 1 echo [ERROR] No se pudo consultar la base. Revise la contrasena y que PostgreSQL este corriendo.
echo.
echo Las que digan FALTA se aplican en orden (docs\INSTALACION.md, seccion 4), con un backup antes.
pause
