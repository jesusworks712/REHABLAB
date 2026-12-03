@echo off
REM ============================================================================
REM  RehabLab - Copia de seguridad de la base de datos (Windows)
REM ----------------------------------------------------------------------------
REM  Crea backups\rehablab_backup_AAAA-MM-DD_HHMM.sql con pg_dump y conserva los
REM  ultimos 30; borra los mas viejos. Deja un registro en backups\backup.log.
REM
REM  USO
REM    Doble clic, o desde una consola:  scripts\backup_db.bat
REM
REM  CONTRASENA
REM    Lo recomendado es no dejarla en este archivo: cree el archivo
REM      %APPDATA%\postgresql\pgpass.conf
REM    con esta linea (y nada mas):
REM      localhost:5432:vitalab_db:vitalab:LA_CONTRASENA
REM    Si ese archivo no existe, se usa PGPASSWORD (variable de abajo).
REM
REM  PROGRAMARLO CON EL PROGRAMADOR DE TAREAS (Task Scheduler)
REM    1. Inicio > "Programador de tareas" > "Crear tarea basica..."
REM    2. Nombre: "Backup RehabLab". Desencadenador: "Diariamente", 8:00 p. m.
REM    3. Accion: "Iniciar un programa".
REM         Programa:     C:\ruta\a\vitalab\scripts\backup_db.bat
REM         Iniciar en:   C:\ruta\a\vitalab\scripts
REM    4. Al terminar, abra las propiedades de la tarea y marque
REM       "Ejecutar tanto si el usuario inicio sesion como si no" y
REM       "Ejecutar con los privilegios mas altos".
REM    O en una consola como administrador (una sola linea):
REM      schtasks /Create /TN "Backup RehabLab" /SC DAILY /ST 20:00 /RU SYSTEM
REM        /TR "\"C:\ruta\a\vitalab\scripts\backup_db.bat\""
REM    Con /RU SYSTEM el pgpass.conf debe estar en
REM      C:\Windows\System32\config\systemprofile\AppData\Roaming\postgresql\
REM    (o deje PGPASSWORD en este archivo).
REM ============================================================================
setlocal EnableExtensions

REM --- Configuracion ----------------------------------------------------------
set "PG_BIN=C:\Program Files\PostgreSQL\18\bin"
set "DB_HOST=localhost"
set "DB_PORT=5432"
set "DB_NAME=vitalab_db"
set "DB_USER=vitalab"
set "KEEP=30"
if not exist "%APPDATA%\postgresql\pgpass.conf" if not defined PGPASSWORD set "PGPASSWORD=vitalab_dev"
REM ----------------------------------------------------------------------------

set "BACKUP_DIR=%~dp0..\backups"
if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"
set "LOG=%BACKUP_DIR%\backup.log"

if not exist "%PG_BIN%\pg_dump.exe" (
  echo [ERROR] No se encontro "%PG_BIN%\pg_dump.exe". Ajuste PG_BIN en este archivo.
  echo %date% %time% ERROR: no se encontro pg_dump.exe >> "%LOG%"
  exit /b 1
)

REM Fecha y hora independientes de la configuracion regional de Windows
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "STAMP=%%i"
set "FILE=%BACKUP_DIR%\rehablab_backup_%STAMP%.sql"

echo Creando copia de seguridad: %FILE%
REM --clean --if-exists: al restaurar, reemplaza las tablas existentes.
REM Las extensiones (uuid-ossp, pgcrypto) son del usuario postgres: no se incluyen
REM para que vitalab pueda restaurar; restore_db.bat las crea si faltan.
"%PG_BIN%\pg_dump.exe" -h %DB_HOST% -p %DB_PORT% -U %DB_USER% -d %DB_NAME% ^
  --format=plain --clean --if-exists --encoding=UTF8 --no-password ^
  --exclude-extension=uuid-ossp --exclude-extension=pgcrypto --file="%FILE%"
if errorlevel 1 (
  echo [ERROR] pg_dump fallo. Revise la contrasena y que PostgreSQL este corriendo.
  echo %date% %time% ERROR: pg_dump fallo >> "%LOG%"
  if exist "%FILE%" del "%FILE%"
  exit /b 1
)

REM Conservar solo los %KEEP% mas recientes
for /f "skip=%KEEP% delims=" %%f in ('dir /b /o-d "%BACKUP_DIR%\rehablab_backup_*.sql" 2^>nul') do (
  del "%BACKUP_DIR%\%%f"
  echo %date% %time% Borrado por antiguedad: %%f >> "%LOG%"
)

for %%A in ("%FILE%") do set "SIZE=%%~zA"
echo %date% %time% OK: rehablab_backup_%STAMP%.sql (%SIZE% bytes) >> "%LOG%"
echo Listo (%SIZE% bytes). Se conservan los ultimos %KEEP% backups en %BACKUP_DIR%
endlocal
exit /b 0
