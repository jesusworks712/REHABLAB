@echo off
REM ============================================================================
REM  RehabLab - Iniciar el sistema (Windows)
REM ----------------------------------------------------------------------------
REM  1. Verifica Python, Node.js, backend\.venv, frontend\node_modules,
REM     PostgreSQL, backend\.env y que los puertos 8000 y 5173 esten libres
REM     (si estan ocupados pregunta si cerrarlos).
REM  2. Abre la ventana "RehabLab API (puerto 8000)" y espera a que /health
REM     responda; luego "RehabLab Web (puerto 5173)" y abre el navegador.
REM  3. Si algo falla, cierra lo que alcanzo a arrancar.
REM
REM  Funciona desde cualquier carpeta (la ruta se toma de este archivo).
REM  Desde otros computadores: http://IP-DE-ESTA-MAQUINA:5173
REM  Para detener: scripts\stop_rehablab.bat. Estado: scripts\status_rehablab.bat
REM
REM  Variables opcionales (pruebas): REHABLAB_API_PORT, REHABLAB_WEB_PORT,
REM  REHABLAB_NO_BROWSER=1 (no abre el navegador), REHABLAB_NO_PAUSE=1.
REM
REM  El archivo esta en UTF-8 (sin BOM) y con fin de linea CRLF. Todo lo que
REM  va antes de "chcp 65001" debe ser ASCII.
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
set "API_TITLE=RehabLab API (puerto %API_PORT%)"
set "WEB_TITLE=RehabLab Web (puerto %WEB_PORT%)"
set "VENVPY=%ROOT%\backend\.venv\Scripts\python.exe"
set "RC=1"

REM ---------------------------------------------------------------- Banner ---
echo.
call :box_top
call :boxline ""
call :boxline " ██████╗ ███████╗██╗  ██╗ █████╗ ██████╗" "%C%"
call :boxline " ██╔══██╗██╔════╝██║  ██║██╔══██╗██╔══██╗" "%C%"
call :boxline " ██████╔╝█████╗  ███████║███████║██████╔╝" "%C%"
call :boxline " ██╔══██╗██╔══╝  ██╔══██║██╔══██║██╔══██╗" "%C%"
call :boxline " ██║  ██║███████╗██║  ██║██║  ██║██████╔╝" "%C%"
call :boxline " ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═════╝  LAB" "%C%"
call :boxline ""
call :boxline " Rehabilitar Laboratorio Clínico S.A.S." "%B%"
call :boxline " Sistema de Gestión de Laboratorio" "%D%"
call :boxline ""
call :box_bottom

REM ---------------------------------------------------------- Verificaciones -
echo.
echo   %B%Verificando requisitos%N%
echo.
set "FAILED=0"

REM 1. Python en el PATH
set "PYVER="
for /f "tokens=2" %%v in ('python --version 2^>nul') do set "PYVER=%%v"
if defined PYVER (
  call :ok "Python !PYVER! encontrado"
) else if exist "%VENVPY%" (
  call :warn "Python no está en el PATH" "Se usará el del entorno virtual. Para corregirlo reinstale Python 3.12 marcando 'Add python.exe to PATH'."
) else (
  call :fail "Python no está instalado o no está en el PATH" "Instale Python 3.12 desde python.org y marque 'Add python.exe to PATH'." "Luego abra una consola nueva y vuelva a ejecutar este script."
)

REM 2. Node.js en el PATH (versión 18 o superior)
set "NODEVER="
for /f "delims=" %%v in ('node --version 2^>nul') do set "NODEVER=%%v"
if defined NODEVER (
  for /f "tokens=1 delims=v." %%m in ("!NODEVER!") do set "NODEMAJOR=%%m"
  if !NODEMAJOR! GEQ 18 (
    call :ok "Node.js !NODEVER:~1! encontrado"
  ) else (
    call :fail "Node.js !NODEVER:~1! es muy antiguo" "Instale Node.js 18 o superior (versión LTS) desde nodejs.org."
  )
) else (
  call :fail "Node.js no está instalado o no está en el PATH" "Instale Node.js LTS desde nodejs.org y abra una consola nueva."
)

REM 3. Entorno virtual del backend
if exist "%VENVPY%" (
  set "VENVVER="
  for /f "tokens=2" %%v in ('call "%VENVPY%" --version 2^>nul') do set "VENVVER=%%v"
  call :ok "Entorno virtual encontrado (backend\.venv, Python !VENVVER!)"
) else (
  call :fail "Falta el entorno virtual backend\.venv" "En una consola, dentro de la carpeta backend, ejecute:" "python -m venv .venv" ".venv\Scripts\python.exe -m pip install -r requirements.txt"
)

REM 4. Dependencias del frontend
if exist "%ROOT%\frontend\node_modules\.bin\vite.cmd" (
  call :ok "Dependencias de frontend instaladas"
) else (
  call :fail "Faltan las dependencias del frontend (frontend\node_modules)" "En una consola, dentro de la carpeta frontend, ejecute:  npm install"
)

REM 5. PostgreSQL
set "PGSVC="
set "PGSTATE="
for /f "tokens=1,2" %%a in ('powershell -NoProfile -Command "$s = @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue); $r = $s | Where-Object { $_.Status -eq 'Running' } | Select-Object -First 1; if (-not $r) { $r = $s | Select-Object -First 1 }; if ($r) { $r.Name + ' ' + $r.Status }"') do (
  set "PGSVC=%%a"
  set "PGSTATE=%%b"
)
if /i "!PGSTATE!"=="Running" (
  call :ok "PostgreSQL corriendo (servicio !PGSVC!)"
) else if defined PGSVC (
  call :fail "PostgreSQL está detenido (servicio !PGSVC!)" "Inícielo en services.msc, o en una consola como administrador:" "net start !PGSVC!"
) else (
  call :port_pids 5432
  if defined PORT_PIDS (
    call :ok "PostgreSQL responde en el puerto 5432"
  ) else (
    call :fail "No se encontró PostgreSQL" "Instale PostgreSQL 16 o superior (vea docs\INSTALACION.md)."
  )
)

REM 6. Archivo .env
if exist "%ROOT%\backend\.env" (
  findstr /b /c:"DATABASE_URL=" "%ROOT%\backend\.env" >nul
  if errorlevel 1 (
    call :fail "El archivo backend\.env no tiene DATABASE_URL" "Agregue la línea DATABASE_URL=postgresql+asyncpg://vitalab:CLAVE@localhost:5432/vitalab_db"
  ) else (
    call :ok "Archivo .env encontrado"
    REM Sin SECRET_KEY propia, cualquiera que conozca el valor por defecto (esta en el codigo)
    REM puede fabricar una sesion de administrador desde la red del laboratorio.
    findstr /r /c:"^SECRET_KEY=..........." "%ROOT%\backend\.env" | findstr /v /c:"CHANGE-THIS" /c:"PEGUE_AQUI" >nul
    if errorlevel 1 call :warn "La SECRET_KEY del .env es la de ejemplo o falta" "Genere una propia (docs\INSTALACION.md, seccion 5) antes de usar datos reales."
  )
) else (
  call :fail "Falta el archivo backend\.env" "En la carpeta backend ejecute:  copy .env.example .env" "Luego ajuste DATABASE_URL y SECRET_KEY (vea docs\INSTALACION.md)."
)

REM 7. Conexion a la base de datos (con el DATABASE_URL del .env, como el backend).
REM    El backend arranca aunque la base no responda, por eso se revisa aqui.
if "%FAILED%"=="0" (
  set "PYTHONIOENCODING=utf-8"
  set "DBMSG="
  pushd "%ROOT%\backend"
  for /f "delims=" %%e in ('call "%VENVPY%" -c "import asyncio, asyncpg; from app.core.config import get_settings as g; u = g().DATABASE_URL.replace('+asyncpg', ''); asyncio.run(asyncio.wait_for(asyncpg.connect(u), 8)); print('OK ' + u.rsplit('/', 1)[-1])" 2^>^&1') do set "DBMSG=%%e"
  popd
  if "!DBMSG:~0,3!"=="OK " (
    call :ok "Conexión a la base de datos !DBMSG:~3!"
  ) else (
    set "DBMSG=!DBMSG:"='!"
    call :fail "No se pudo conectar a la base de datos" "!DBMSG!" "Revise DATABASE_URL (usuario y contraseña) en backend\.env."
  )
)

if "%FAILED%"=="1" (
  echo.
  echo   %R%No se puede iniciar RehabLab.%N% Corrija lo marcado con %R%[×]%N% y vuelva a ejecutar este script.
  goto :end
)

REM 8 y 9. Puertos
call :check_port %API_PORT% "backend"
if errorlevel 1 goto :end
call :check_port %WEB_PORT% "frontend"
if errorlevel 1 goto :end

REM ----------------------------------------------------------------- Arranque -
echo.
echo   %B%Iniciando RehabLab%N%
echo.
call :info "Iniciando el backend en el puerto %API_PORT%..."
start "%API_TITLE%" /D "%ROOT%\backend" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port %API_PORT%"
ping -n 6 127.0.0.1 >nul
call :wait_http "http://127.0.0.1:%API_PORT%/health" 25
if errorlevel 1 (
  call :fail "El backend no respondió en 30 segundos" "Revise el mensaje de error en la ventana !API_TITLE!." "Revise DATABASE_URL y SECRET_KEY en backend\.env y que PostgreSQL esté corriendo."
  goto :startup_failed
)
call :ok "Backend respondiendo en http://127.0.0.1:%API_PORT%/health"

call :info "Iniciando el frontend en el puerto %WEB_PORT%..."
if exist "%ROOT%\frontend\dist\index.html" (
  call :ok "Usando el build compilado (frontend\dist)"
  start "%WEB_TITLE%" /D "%ROOT%\frontend" cmd /k "npx vite preview --host 0.0.0.0 --port %WEB_PORT% --strictPort"
) else (
  call :info "Sin build compilado; usando el servidor de desarrollo"
  start "%WEB_TITLE%" /D "%ROOT%\frontend" cmd /k "npm run dev -- --host 0.0.0.0 --port %WEB_PORT% --strictPort"
)
ping -n 6 127.0.0.1 >nul
call :wait_http "http://127.0.0.1:%WEB_PORT%/" 25
if errorlevel 1 (
  call :fail "El frontend no respondió en 30 segundos" "Revise el mensaje de error en la ventana !WEB_TITLE!." "Si faltan paquetes, ejecute npm install en la carpeta frontend."
  goto :startup_failed
)
call :ok "Frontend respondiendo en http://localhost:%WEB_PORT%"

if defined REHABLAB_NO_BROWSER (
  call :info "Navegador no abierto (REHABLAB_NO_BROWSER)"
) else (
  start "" "http://localhost:%WEB_PORT%"
  call :ok "Navegador abierto en http://localhost:%WEB_PORT%"
)

REM ------------------------------------------------------------------ Resumen -
call :get_ip
echo.
call :box_top
call :boxline "RehabLab está corriendo" "%G%"
call :box_sep
call :boxline ""
call :boxline "Frontend:   http://localhost:%WEB_PORT%"
call :boxline "API:        http://127.0.0.1:%API_PORT%"
call :boxline "API Docs:   http://127.0.0.1:%API_PORT%/docs"
call :boxline ""
call :boxline "Admin:      admin@rehabilitarlab.com"
call :boxline ""
call :boxline "Desde otros PC:  http://%LANIP%:%WEB_PORT%"
call :boxline "(La IP se obtiene con: ipconfig)" "%D%"
call :boxline ""
call :boxline "Atención: no cierre las ventanas 'RehabLab API' y" "%Y%"
call :boxline "'RehabLab Web' mientras use el sistema." "%Y%"
call :boxline ""
call :boxline "Para detener:  scripts\stop_rehablab.bat"
call :boxline "Estado:        scripts\status_rehablab.bat"
call :boxline ""
call :box_bottom
set "RC=0"
goto :end

:startup_failed
echo.
if not defined REHABLAB_NO_PAUSE (
  echo   %Y%Lea el error en la ventana de RehabLab antes de continuar.%N%
  echo   Al presionar una tecla se cerrará lo que alcanzó a arrancar.
  pause >nul
)
call :info "Cerrando lo que alcanzó a arrancar..."
call :kill_port %API_PORT%
call :kill_port %WEB_PORT%
taskkill /FI "WINDOWTITLE eq %API_TITLE%*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq %WEB_TITLE%*" /T /F >nul 2>&1
call :ok "No quedaron procesos de RehabLab abiertos"
echo.
echo   %R%RehabLab no pudo iniciar.%N%
goto :end

REM ==================================================================== Fin ===
:end
echo.
call :maybe_pause
chcp %OLDCP% >nul
endlocal & exit /b %RC%

REM ============================================================ Subrutinas ===
:check_port
REM %1 = puerto, %2 = nombre. Devuelve 1 si queda ocupado.
call :port_pids %~1
if not defined PORT_PIDS (
  call :ok "Puerto %~1 disponible"
  exit /b 0
)
call :warn "Puerto %~1 ocupado (lo necesita el %~2)"
for %%p in (%PORT_PIDS%) do (
  set "PNAME=desconocido"
  for /f "tokens=1 delims=," %%n in ('tasklist /FI "PID eq %%p" /FO CSV /NH 2^>nul') do set "PNAME=%%~n"
  echo       %D%Proceso: !PNAME! ^(PID %%p^)%N%
)
set "ANS="
set /p "ANS=%N%      ¿Desea cerrarlo automáticamente? (S/N): "
if /i "!ANS!"=="S" goto :check_port_kill
if /i "!ANS!"=="SI" goto :check_port_kill
if /i "!ANS!"=="SÍ" goto :check_port_kill
echo.
echo   %R%No se cerró nada.%N% Si RehabLab ya está corriendo, ábralo en http://localhost:%WEB_PORT%
echo   Si es otro programa, ciérrelo o use scripts\stop_rehablab.bat y vuelva a intentarlo.
exit /b 1
:check_port_kill
call :kill_port %~1
ping -n 2 127.0.0.1 >nul
call :port_pids %~1
if defined PORT_PIDS (
  call :fail "No se pudo liberar el puerto %~1" "Ejecute este script como administrador o cierre el programa a mano."
  exit /b 1
)
call :ok "Puerto %~1 liberado"
exit /b 0

:port_pids
REM Deja en PORT_PIDS los PID que escuchan en el puerto %1 (vacío si ninguno).
set "PORT_PIDS= "
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%~1 .*LISTENING"') do (
  if not "%%p"=="0" if "!PORT_PIDS: %%p =!"=="!PORT_PIDS!" set "PORT_PIDS=!PORT_PIDS!%%p "
)
if "!PORT_PIDS!"==" " set "PORT_PIDS="
exit /b 0

:kill_port
call :port_pids %~1
if not defined PORT_PIDS exit /b 0
for %%p in (%PORT_PIDS%) do (
  call :tree_root %%p
  taskkill /PID !ROOTPID! /T /F >nul 2>&1
)
exit /b 0

:tree_root
REM %1 = PID. Deja en ROOTPID la ventana "cmd /k" que lo lanzo (uvicorn o npm run dev)
REM para cerrar tambien la ventana; si no la encuentra, el mismo PID.
set "ROOTPID=%~1"
for /f "delims=" %%r in ('powershell -NoProfile -Command "$p = %~1; $root = $p; for ($i = 0; $i -lt 8 -and $p; $i++) { $x = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p); if (-not $x) { break }; if ($x.Name -eq 'cmd.exe' -and $x.CommandLine -match '/k' -and $x.CommandLine -match 'uvicorn|npm run dev') { $root = $x.ProcessId }; $p = $x.ParentProcessId }; $root"') do set "ROOTPID=%%r"
exit /b 0

:wait_http
REM %1 = URL, %2 = intentos (uno por segundo). Devuelve 0 si responde.
powershell -NoProfile -Command "for ($i = 0; $i -lt %~2; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri '%~1'; if ($r.StatusCode -lt 400) { exit 0 } } catch { }; Start-Sleep -Seconds 1 }; exit 1"
exit /b %errorlevel%

:get_ip
set "LANIP="
for /f "delims=" %%i in ('powershell -NoProfile -Command "$c = Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1; if ($c) { $c.IPv4Address[0].IPAddress } else { (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress }"') do set "LANIP=%%i"
if not defined LANIP set "LANIP=IP-DE-ESTA-MAQUINA"
exit /b 0

:maybe_pause
REM Pausa solo si el script se abrió con doble clic (para que no se cierre la ventana).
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
REM %1 = texto (máx. 56 caracteres, sin signos de exclamación), %2 = color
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
:fail
set "FAILED=1"
echo   %R%[×] %~1%N%
if not "%~2"=="" echo       %Y%→%N% %~2
if not "%~3"=="" echo         %~3
if not "%~4"=="" echo         %~4
exit /b 0
