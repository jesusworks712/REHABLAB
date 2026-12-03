@echo off
REM ============================================================================
REM  RehabLab - Detener el sistema (Windows)
REM ----------------------------------------------------------------------------
REM  Cierra los procesos que escuchan en el puerto 8000 (backend, uvicorn) y
REM  5173 (frontend, node), con sus procesos hijos, y las ventanas que abrio
REM  start_rehablab.bat. No toca otros programas de Node o Python.
REM  La base de datos (PostgreSQL) sigue corriendo como servicio de Windows.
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
if defined REHABLAB_API_PORT (set "API_PORT=%REHABLAB_API_PORT%") else (set "API_PORT=8000")
if defined REHABLAB_WEB_PORT (set "WEB_PORT=%REHABLAB_WEB_PORT%") else (set "WEB_PORT=5173")
set "CLOSED=0"

echo.
call :box_top
call :boxline "RehabLab  ·  Deteniendo el sistema" "%C%"
call :box_bottom

echo.
echo   %B%Procesos%N%
echo.
call :stop_port %API_PORT% "backend"
call :stop_port %WEB_PORT% "frontend"

echo.
echo   %B%Ventanas%N%
echo.
set "WCLOSED=0"
call :stop_window "RehabLab API (puerto %API_PORT%)*"
call :stop_window "RehabLab Web (puerto %WEB_PORT%)*"
REM Títulos que usaba la versión anterior de start_rehablab.bat
call :stop_window "RehabLab API"
call :stop_window "RehabLab API -*"
call :stop_window "RehabLab Web"
call :stop_window "RehabLab Web -*"
if "%WCLOSED%"=="0" call :info "No quedaron otras ventanas de RehabLab abiertas"

echo.
echo   %B%Puertos%N%
echo.
ping -n 2 127.0.0.1 >nul
set "STILL=0"
call :verify_free %API_PORT%
call :verify_free %WEB_PORT%

echo.
call :box_top
if "%STILL%"=="1" (
  call :boxline "RehabLab no se detuvo por completo" "%R%"
  call :box_sep
  call :boxline ""
  call :boxline "Algún puerto sigue ocupado. Ejecute este script"
  call :boxline "como administrador o reinicie la máquina."
) else (
  if "%CLOSED%"=="1" (
    call :boxline "RehabLab se detuvo correctamente. Hasta pronto." "%G%"
  ) else (
    call :boxline "RehabLab no estaba corriendo." "%G%"
  )
  call :box_sep
  call :boxline ""
  call :boxline "La base de datos (PostgreSQL) sigue encendida;" "%D%"
  call :boxline "los datos quedan guardados." "%D%"
)
call :boxline ""
call :boxline "Para volver a iniciar:  scripts\start_rehablab.bat"
call :boxline ""
call :box_bottom
echo.
call :maybe_pause
chcp %OLDCP% >nul
if "%STILL%"=="1" (endlocal & exit /b 1)
endlocal & exit /b 0

REM ============================================================ Subrutinas ===
:stop_port
REM %1 = puerto, %2 = nombre
call :port_pids %~1
if not defined PORT_PIDS (
  call :info "Puerto %~1 (%~2): no había nada corriendo"
  exit /b 0
)
for %%p in (%PORT_PIDS%) do (
  set "PNAME="
  for /f "tokens=1 delims=," %%n in ('tasklist /FI "PID eq %%p" /FO CSV /NH 2^>nul ^| findstr /c:","') do set "PNAME=%%~n"
  if defined PNAME (
    call :tree_root %%p
    taskkill /PID !ROOTPID! /T /F >nul 2>&1
    if errorlevel 1 (
      call :fail "No se pudo cerrar !PNAME! (PID %%p) del puerto %~1" "Ejecute este script como administrador."
    ) else (
      call :ok "Cerrado !PNAME! (PID %%p) del puerto %~1 (%~2)"
      if not "!ROOTPID!"=="%%p" call :ok "Cerrada su ventana (cmd.exe, PID !ROOTPID!)"
      set "CLOSED=1"
    )
  )
)
exit /b 0

:tree_root
REM %1 = PID. Deja en ROOTPID la ventana "cmd /k" que lo lanzo (uvicorn o npm run dev)
REM para cerrar tambien la ventana; si no la encuentra, el mismo PID.
set "ROOTPID=%~1"
for /f "delims=" %%r in ('powershell -NoProfile -Command "$p = %~1; $root = $p; for ($i = 0; $i -lt 8 -and $p; $i++) { $x = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p); if (-not $x) { break }; if ($x.Name -eq 'cmd.exe' -and $x.CommandLine -match '/k' -and $x.CommandLine -match 'uvicorn|npm run dev') { $root = $x.ProcessId }; $p = $x.ParentProcessId }; $root"') do set "ROOTPID=%%r"
exit /b 0

:stop_window
REM %1 = filtro del título de la ventana (admite * al final)
for /f "tokens=1,2 delims=," %%a in ('tasklist /FI "WINDOWTITLE eq %~1" /FO CSV /NH 2^>nul') do (
  if not "%%~b"=="" (
    taskkill /PID %%~b /T /F >nul 2>&1
    if not errorlevel 1 (
      call :ok "Cerrada la ventana %~1 (%%~a, PID %%~b)"
      set "WCLOSED=1"
      set "CLOSED=1"
    )
  )
)
exit /b 0

:verify_free
call :port_pids %~1
if defined PORT_PIDS (
  call :fail "Puerto %~1 sigue ocupado (PID%PORT_PIDS%)"
  set "STILL=1"
) else (
  call :ok "Puerto %~1 libre"
)
exit /b 0

:port_pids
set "PORT_PIDS= "
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%~1 .*LISTENING"') do (
  if not "%%p"=="0" if "!PORT_PIDS: %%p =!"=="!PORT_PIDS!" set "PORT_PIDS=!PORT_PIDS!%%p "
)
if "!PORT_PIDS!"==" " set "PORT_PIDS="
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
:box_sep
echo   %BC%╠%HR%╣%N%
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
:fail
echo   %R%[×] %~1%N%
if not "%~2"=="" echo       %Y%→%N% %~2
exit /b 0
