@echo off
REM ============================================================================
REM  RehabLab - Estado del sistema (Windows)
REM ----------------------------------------------------------------------------
REM  Muestra, sin cambiar nada: si el backend (8000) y el frontend (5173)
REM  estan corriendo y responden, si PostgreSQL esta corriendo, el espacio en
REM  disco, el ultimo backup (segun backups\backup.log) y la IP para entrar
REM  desde otros computadores.
REM
REM  Variables opcionales (pruebas): REHABLAB_API_PORT, REHABLAB_WEB_PORT,
REM  REHABLAB_NO_PAUSE=1.
REM  El archivo esta en UTF-8 (sin BOM) y con fin de linea CRLF.
REM ============================================================================
setlocal EnableExtensions EnableDelayedExpansion
for /f "tokens=2 delims=:." %%c in ('chcp') do set "OLDCP=%%c"
set "OLDCP=%OLDCP: =%"
chcp 65001 >nul
call :init_ui

set "SCRIPT_NAME=%~nx0"
set "ROOT=%~dp0.."
for %%I in ("%ROOT%") do set "ROOT=%%~fI"
if defined REHABLAB_API_PORT (set "API_PORT=%REHABLAB_API_PORT%") else (set "API_PORT=8000")
if defined REHABLAB_WEB_PORT (set "WEB_PORT=%REHABLAB_WEB_PORT%") else (set "WEB_PORT=5173")

for /f "delims=" %%d in ('powershell -NoProfile -Command "(Get-Date).ToString('yyyy-MM-dd HH:mm')"') do set "NOW=%%d"
echo.
call :box_top
call :boxline "RehabLab  ·  Estado del sistema" "%C%"
call :boxline "%NOW%" "%D%"
call :box_bottom

REM ------------------------------------------------------------ Servicios ----
echo.
echo   %B%Servicios%N%
echo.
call :service_status %API_PORT% "Backend (API)" "http://127.0.0.1:%API_PORT%/health"
call :service_status %WEB_PORT% "Frontend (web)" "http://127.0.0.1:%WEB_PORT%/"

set "PGSVC="
set "PGSTATE="
for /f "tokens=1,2" %%a in ('powershell -NoProfile -Command "$s = @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue); $r = $s | Where-Object { $_.Status -eq 'Running' } | Select-Object -First 1; if (-not $r) { $r = $s | Select-Object -First 1 }; if ($r) { $r.Name + ' ' + $r.Status }"') do (
  set "PGSVC=%%a"
  set "PGSTATE=%%b"
)
call :port_pids 5432
if /i "!PGSTATE!"=="Running" (
  if defined PORT_PIDS (
    call :ok "PostgreSQL corriendo (servicio !PGSVC!, puerto 5432)"
  ) else (
    call :warn "El servicio !PGSVC! está iniciado pero no escucha en el puerto 5432"
  )
) else if defined PGSVC (
  call :bad "PostgreSQL detenido (servicio !PGSVC!)" "Inícielo en services.msc o, como administrador:  net start !PGSVC!"
) else if defined PORT_PIDS (
  call :ok "PostgreSQL responde en el puerto 5432"
) else (
  call :bad "No se encontró PostgreSQL"
)

REM ---------------------------------------------------------------- Disco ----
echo.
echo   %B%Disco%N%
echo.
set "DRIVE=%ROOT:~0,1%"
set "FREEGB="
for /f "tokens=1,* delims=|" %%a in ('powershell -NoProfile -Command "$d = Get-PSDrive -Name '%DRIVE%'; $t = $d.Used + $d.Free; '{0}|{1:N1} GB libres de {2:N1} GB ({3:N1} GB usados)' -f [math]::Floor($d.Free / 1GB), ($d.Free / 1GB), ($t / 1GB), ($d.Used / 1GB)"') do (
  set "FREEGB=%%a"
  set "DISKTXT=%%b"
)
if not defined FREEGB (
  call :warn "No se pudo leer el espacio del disco %DRIVE%:"
) else if !FREEGB! LSS 2 (
  call :bad "Disco %DRIVE%: !DISKTXT!" "Queda muy poco espacio: libere espacio o mueva backups viejos a otro disco."
) else if !FREEGB! LSS 10 (
  call :warn "Disco %DRIVE%: !DISKTXT!" "Se recomiendan al menos 10 GB libres."
) else (
  call :ok "Disco %DRIVE%: !DISKTXT!"
)

REM -------------------------------------------------------------- Backups ----
echo.
echo   %B%Último backup%N%
echo.
set "BK_STATE="
for /f "tokens=1-6 delims=|" %%a in ('powershell -NoProfile -Command "$dir = '%ROOT%\backups'; $f = Join-Path $dir 'backup.log'; if (-not (Test-Path -LiteralPath $f)) { 'NOLOG'; exit }; $lines = @(Get-Content -LiteralPath $f); $ok = $lines | Where-Object { $_ -match 'OK: rehablab_backup_' } | Select-Object -Last 1; $lastErr = if ($lines.Count -and $lines[-1] -match 'ERROR') { 'ERR' } else { '-' }; if (-not $ok) { 'NOOK|' + $lastErr; exit }; $null = $ok -match 'rehablab_backup_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})\.sql'; $n = $Matches[0]; $dt = Get-Date -Year $Matches[1] -Month $Matches[2] -Day $Matches[3] -Hour $Matches[4] -Minute $Matches[5] -Second 0; $days = ((Get-Date).Date - $dt.Date).Days; $p = Join-Path $dir $n; $size = if (Test-Path -LiteralPath $p) { '{0:N0} KB' -f ((Get-Item -LiteralPath $p).Length / 1KB) } else { 'BORRADO' }; 'OK|' + $n + '|' + $dt.ToString('yyyy-MM-dd HH:mm') + '|' + $days + '|' + $size + '|' + $lastErr"') do (
  set "BK_STATE=%%a"
  set "BK_NAME=%%b"
  set "BK_DATE=%%c"
  set "BK_DAYS=%%d"
  set "BK_SIZE=%%e"
  set "BK_ERR=%%f"
)
if "!BK_STATE!"=="NOLOG" (
  call :bad "Nunca se ha hecho un backup (no existe backups\backup.log)" "Ejecute scripts\backup_db.bat y prográmelo a diario (vea docs\INSTALACION.md)."
) else if "!BK_STATE!"=="NOOK" (
  call :bad "El registro no tiene ningún backup exitoso" "Revise backups\backup.log y ejecute scripts\backup_db.bat."
) else if "!BK_STATE!"=="OK" (
  if "!BK_DAYS!"=="0" (set "BK_AGO=hoy") else if "!BK_DAYS!"=="1" (set "BK_AGO=hace 1 día") else (set "BK_AGO=hace !BK_DAYS! días")
  if "!BK_SIZE!"=="BORRADO" (
    call :warn "!BK_DATE! ^(!BK_AGO!^): !BK_NAME!" "El archivo ya no está en la carpeta backups."
  ) else if !BK_DAYS! GTR 1 (
    call :warn "!BK_DATE! ^(!BK_AGO!^): !BK_NAME!, !BK_SIZE!" "El backup diario no se está haciendo: revise el Programador de tareas."
  ) else (
    call :ok "!BK_DATE! ^(!BK_AGO!^): !BK_NAME!, !BK_SIZE!"
  )
) else (
  call :warn "No se pudo leer backups\backup.log"
)
if "!BK_ERR!"=="ERR" call :bad "El último intento de backup falló (vea backups\backup.log)"

REM ----------------------------------------------------------------- Red ------
echo.
echo   %B%Acceso desde otros PC%N%
echo.
call :get_ip
if "!LANIP!"=="" (
  call :warn "No se encontró una IP de red" "Revise la conexión de red con ipconfig."
) else (
  call :info "IP de esta máquina: !LANIP!"
  call :info "Desde otros PC abra:  http://!LANIP!:%WEB_PORT%"
)
echo.
call :maybe_pause
chcp %OLDCP% >nul
endlocal & exit /b 0

REM ============================================================ Subrutinas ===
:service_status
REM %1 = puerto, %2 = nombre, %3 = URL a probar
call :port_pids %~1
if not defined PORT_PIDS (
  call :bad "%~2 detenido (puerto %~1 libre)" "Inícielo con scripts\start_rehablab.bat"
  exit /b 0
)
set "PNAME=desconocido"
for %%p in (%PORT_PIDS%) do (
  for /f "tokens=1 delims=," %%n in ('tasklist /FI "PID eq %%p" /FO CSV /NH 2^>nul') do set "PNAME=%%~n"
  set "PPID=%%p"
)
call :wait_http "%~3" 1
if errorlevel 1 (
  call :warn "%~2: hay un proceso en el puerto %~1 (!PNAME!, PID !PPID!) pero no responde" "Reinícielo con scripts\stop_rehablab.bat y luego start_rehablab.bat."
) else (
  call :ok "%~2 corriendo en el puerto %~1 (!PNAME!, PID !PPID!)"
)
exit /b 0

:port_pids
set "PORT_PIDS= "
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%~1 .*LISTENING"') do (
  if not "%%p"=="0" if "!PORT_PIDS: %%p =!"=="!PORT_PIDS!" set "PORT_PIDS=!PORT_PIDS!%%p "
)
if "!PORT_PIDS!"==" " set "PORT_PIDS="
exit /b 0

:wait_http
powershell -NoProfile -Command "for ($i = 0; $i -lt %~2; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri '%~1'; if ($r.StatusCode -lt 400) { exit 0 } } catch { }; Start-Sleep -Seconds 1 }; exit 1"
exit /b %errorlevel%

:get_ip
set "LANIP="
for /f "delims=" %%i in ('powershell -NoProfile -Command "$c = Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1; if ($c) { $c.IPv4Address[0].IPAddress } else { (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress }"') do set "LANIP=%%i"
exit /b 0

:maybe_pause
if defined REHABLAB_NO_PAUSE exit /b 0
set "CL=!CMDCMDLINE:"=!"
if /i "!CL:%SCRIPT_NAME%=!"=="!CL!" exit /b 0
echo   %D%Presione una tecla para cerrar esta ventana.%N%
pause >nul
exit /b 0

:init_ui
for /f %%a in ('echo prompt $E ^| cmd') do set "ESC=%%a"
set "N=%ESC%[0m"
set "G=%ESC%[92m"
set "R=%ESC%[91m"
set "Y=%ESC%[93m"
set "C=%ESC%[96m"
set "B=%ESC%[1;97m"
set "D=%ESC%[90m"
set "BC=%ESC%[36m"
set "PAD=                                                            "
set "HR=══════════════════════════════════════════════════════════"
exit /b 0

:box_top
echo   %BC%╔%HR%╗%N%
exit /b 0
:box_bottom
echo   %BC%╚%HR%╝%N%
exit /b 0
:boxline
set "BL=%~1%PAD%"
echo   %BC%║%N%  %~2!BL:~0,56!%N%%BC%║%N%
exit /b 0

:ok
echo   %G%[√]%N% %~1
exit /b 0
:info
echo   %C%[i]%N% %~1
exit /b 0
:warn
echo   %Y%[^^!]%N% %~1
if not "%~2"=="" echo       %D%%~2%N%
exit /b 0
:bad
echo   %R%[×] %~1%N%
if not "%~2"=="" echo       %Y%→%N% %~2
exit /b 0
