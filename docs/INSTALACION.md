# Instalación de RehabLab en una máquina Windows del laboratorio

RehabLab es el sistema de inventario, costeo y rentabilidad de **Rehabilitar Laboratorio Clínico S.A.S.** Corre completo en una máquina virtual Windows dentro del laboratorio. No se usan servidores en internet, dominio, HTTPS ni Docker.

```
Navegador (cualquier PC del laboratorio)
        │  http://IP-DE-LA-MAQUINA:5173
        ▼
Frontend (Node, puerto 5173) ──► Backend / API (Python, puerto 8000) ──► PostgreSQL (puerto 5432)
```

> **Nombres técnicos.** El sistema se llama RehabLab, pero la base de datos se llama `vitalab_db`, su usuario es `vitalab` y la carpeta del proyecto es `vitalab`. Son nombres internos: no los cambie.

---

## 1. Requisitos

| Programa | Versión | Descarga |
|---|---|---|
| Python | 3.12 | https://www.python.org/downloads/windows/ |
| Node.js | 18 o superior (LTS) | https://nodejs.org/ |
| PostgreSQL | 16 o superior (incluye pgAdmin 4) | https://www.postgresql.org/download/windows/ |

La máquina necesita al menos 4 GB de RAM y 10 GB libres en disco.

**Al instalar:**

- **Python:** marque **"Add python.exe to PATH"** en la primera pantalla.
- **Node.js:** deje las opciones por defecto.
- **PostgreSQL:**
  - Anote la contraseña que le pida para el usuario `postgres`; se necesita una sola vez.
  - Deje el puerto **5432**.
  - Instale también **pgAdmin 4**.

> Los scripts asumen PostgreSQL en `C:\Program Files\PostgreSQL\18\`. Si instaló otra versión (por ejemplo 16), cambie `18` por `16` en la línea `PG_BIN=` de `scripts\backup_db.bat` y `scripts\restore_db.bat`.

Para comprobarlo, abra **Símbolo del sistema** y escriba:

```bat
python --version
node --version
```

---

## 2. Copiar el proyecto

Copie la carpeta `vitalab` completa a la máquina, por ejemplo en `C:\RehabLab\vitalab`. En esta guía la llamamos **carpeta del proyecto**.

---

## 3. Crear la base de datos en pgAdmin 4

1. Abra **pgAdmin 4** y conéctese al servidor con la contraseña de `postgres`.
2. **Crear el usuario:** clic derecho en **Login/Group Roles** > **Create** > **Login/Group Role…**
   - Pestaña *General*: Name = `vitalab`.
   - Pestaña *Definition*: escriba una contraseña segura y anótela.
   - Pestaña *Privileges*: active **Can login?**
   - Clic en **Save**.
3. **Crear la base:** clic derecho en **Databases** > **Create** > **Database…**
   - Database = `vitalab_db`.
   - Owner = **`vitalab`**. Esto es importante: si queda como `postgres`, las actualizaciones futuras fallan.
   - Clic en **Save**.

---

## 4. Cargar el esquema

Hágalo **conectado como `vitalab`**, no como `postgres`, para que todas las tablas y tipos queden a nombre de `vitalab`.

En **Símbolo del sistema**, desde la carpeta del proyecto:

```bat
cd C:\RehabLab\vitalab
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\schema.sql
```

El esquema ya trae todas las migraciones. Las de `database\migrations\` solo se aplican a bases creadas antes de cada cambio, y el proyecto no usa Alembic.

El esquema crea el usuario administrador:

- Correo: `admin@rehabilitarlab.com`
- Contraseña inicial: `admin_temp_2026`

**Cámbiela antes de usar el sistema con datos reales:** entre como admin y haga clic en su nombre (arriba a la derecha) > **Cambiar contraseña**. Cada usuario puede cambiar la suya igual; el cambio queda en la auditoría. Los demás usuarios (coordinación, auxiliares, bacteriólogos…) se crean en **Administración › Usuarios**. Si alguien olvida su contraseña, el administrador la restablece desde esa misma pantalla; si el olvidado es el administrador, vea "Se olvidó una contraseña" en la sección 10.

**Base creada antes de diciembre de 2026:** aplique las migraciones que falten, en orden. La `005_suppliers_purchase_orders_audit.sql` agrega proveedores, pedidos de compra y la auditoría completa; la `006_lab_extensions.sql`, el rol bacteriólogo con su Kardex, equipos, cierre de períodos, producción importada del Cubo, estadística de pedidos, conciliación mensual y traslados; la `007_supplier_incident_details.sql`, el detalle de los incidentes de proveedor (evidencia, acción correctiva, fecha límite, responsable); la `008_skylab_incident_types.sql`, el catálogo oficial de tipos de incidente de proveedor (PROV0000–PROV8012); la `009_enterprise_import.sql`, la importación de estadísticas de Enterprise y el rol estadística; la `010_enterprise_portafolio.sql`, la anulación de importaciones y los controles por examen; la `011_enterprise_hoja_plana.sql`, la hoja plana de Enterprise; la `012_conteo_fisico.sql`, el conteo físico mensual de bodega y neveras; la `013_audit_flujos.sql`, los datos del mapa del sistema; la `014_bodega_solicitudes_temperaturas.sql`, las solicitudes de reactivos a la bodega y el registro de temperaturas de neveras; la `015_bodega_avisos_facturas.sql`, los avisos de la bodega, las facturas, la temperatura de llegada y el tipo de producto del Kardex. Después de actualizar el código corra también `pip install -r requirements.txt` en `backend` (el acta de hallazgos en PDF usa `reportlab`) y `npm install` en `frontend` (el mapa del sistema usa `@xyflow/react` y `@dagrejs/dagre`):

```bat
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\005_suppliers_purchase_orders_audit.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\006_lab_extensions.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\007_supplier_incident_details.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\008_skylab_incident_types.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\009_enterprise_import.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\010_enterprise_portafolio.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\011_enterprise_hoja_plana.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\012_conteo_fisico.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\013_audit_flujos.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\014_bodega_solicitudes_temperaturas.sql
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -f database\migrations\015_bodega_avisos_facturas.sql
```

Haga un backup antes (sección 9). Ejecute la 006 y la 009 sin la opción `-1`: agregan valores a tipos ENUM y eso no se puede hacer dentro de una sola transacción. Corra solo las que falten (para saberlo, doble clic en `scripts\estado_migraciones.bat`): volver a correr una ya aplicada puede fallar a mitad.

---

## 5. Configurar el backend (archivo `.env`)

```bat
cd C:\RehabLab\vitalab\backend
copy .env.example .env
```

Abra `backend\.env` con el Bloc de notas y ajuste estas líneas:

```ini
DEBUG=false
DATABASE_URL=postgresql+asyncpg://vitalab:LA_CONTRASENA_DE_VITALAB@localhost:5432/vitalab_db
SECRET_KEY=PEGUE_AQUI_UNA_CLAVE_LARGA
CORS_ORIGINS=["http://localhost:5173"]
TIMEZONE=America/Bogota
```

Para generar la `SECRET_KEY`, ejecute el siguiente comando y pegue el resultado. Si la cambia después, todos los usuarios deberán volver a iniciar sesión.

```bat
python -c "import secrets; print(secrets.token_hex(32))"
```

> El archivo `.env` contiene contraseñas: no lo comparta ni lo envíe por correo.

---

## 6. Instalar dependencias

**Backend (Python).** Se instala en un entorno propio dentro de `backend\.venv`:

```bat
cd C:\RehabLab\vitalab\backend
python -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

**Frontend (Node):**

```bat
cd C:\RehabLab\vitalab\frontend
npm install
```

---

## 7. Datos de demostración (opcional)

Para capacitación o pruebas, cargue datos realistas: proveedores, 20 productos con lotes, 15 procedimientos CUPS con recetas, 3 contratos EPS y unos 70 exámenes de los últimos 3 meses. Desde la carpeta del proyecto:

```bat
backend\.venv\Scripts\python.exe database\seed_demo.py
```

- Se puede ejecutar varias veces sin duplicar datos.
- Crea usuarios de prueba con contraseña `Lab2024*`: coordinación, auxiliar, gerencia, compras y auditoría, y tres bacteriólogos con sus secciones (`isabel@`: Hematología y Coagulación; `paula@`: Química; `luis.palencia@`: Microbiología y Uroanálisis, todos `@rehabilitarlab.com`). También el catálogo de productos de cada proveedor.
- **No lo use en la base de producción** con datos reales.

---

## 8. Arrancar y detener el sistema

| Acción | Cómo |
|---|---|
| Iniciar | Doble clic en `scripts\start_rehablab.bat` |
| Detener | Doble clic en `scripts\stop_rehablab.bat` |

**Al iniciar:**

- Se abren dos ventanas negras, **RehabLab API** y **RehabLab Web**. No las cierre mientras se use el sistema.
- Cuando todo responde, se abre el navegador en **http://localhost:5173**.

**Al detener:**

- Se cierran el backend y el frontend.
- PostgreSQL sigue corriendo como servicio de Windows; es normal.

**Desde otros computadores del laboratorio:**

1. En la máquina de RehabLab, ejecute `ipconfig` y anote la **Dirección IPv4** (por ejemplo `192.168.1.20`).
2. En los otros equipos, abra `http://192.168.1.20:5173`.
3. La primera vez, Windows pregunta si permite el acceso de **Node.js** en la red: elija **Redes privadas** y **Permitir**.

**Para que arranque solo al encender la máquina:**

1. Presione `Win + R`, escriba `shell:startup` y presione Enter.
2. En la carpeta que se abre, cree un acceso directo a `scripts\start_rehablab.bat`.

**Al iniciar, el backend también:**

- Marca como vencidos los lotes y contratos que ya vencieron.
- Genera las alertas del día: lotes por vencer, stock mínimo, INVIMA y contratos.

---

## 9. Copias de seguridad automáticas

`scripts\backup_db.bat` guarda la base en `backups\rehablab_backup_AAAA-MM-DD_HHMM.sql` y conserva los **últimos 30** (borra los más viejos). Cada ejecución queda anotada en `backups\backup.log`.

### 9.1 Guardar la contraseña sin escribirla en el script

1. Cree la carpeta `%APPDATA%\postgresql\`: péguela en la barra de direcciones del Explorador y créela si no existe.
2. Dentro, cree el archivo `pgpass.conf` con una sola línea:

   ```
   localhost:5432:vitalab_db:vitalab:LA_CONTRASENA_DE_VITALAB
   ```

Si ese archivo no existe, el script usa la contraseña de desarrollo (`vitalab_dev`) escrita en él. En producción, use `pgpass.conf`.

Pruebe con doble clic en `scripts\backup_db.bat`: debe aparecer el archivo nuevo en `backups\`.

### 9.2 Programarlo con el Programador de tareas

1. Inicio > **Programador de tareas** > **Crear tarea básica…**
2. Nombre: `Backup RehabLab`. Desencadenador: **Diariamente**, a las **8:00 p. m.**, o a una hora en que la máquina esté encendida.
3. Acción: **Iniciar un programa**.
   - Programa o script: `C:\RehabLab\vitalab\scripts\backup_db.bat`
   - Iniciar en: `C:\RehabLab\vitalab\scripts`
4. Finalice. Luego abra la tarea (doble clic) y en la pestaña *General*:
   - Marque **Ejecutar tanto si el usuario inició sesión como si no**.
   - Marque **Ejecutar con los privilegios más altos**.
   - Acepte; Windows pedirá la contraseña del usuario.
5. Para probarla: clic derecho en la tarea > **Ejecutar**, y revise `backups\backup.log`.

> **Copie los backups fuera de la máquina virtual** al menos una vez por semana (disco externo o carpeta de red). Si se daña la máquina, se pierden los backups que estén dentro de ella.

### 9.3 Restaurar un backup

1. Detenga RehabLab con `scripts\stop_rehablab.bat`.
2. Restaure. Puede arrastrar el archivo `.sql` sobre `restore_db.bat`, o escribir en el Símbolo del sistema:

   ```bat
   cd C:\RehabLab\vitalab
   scripts\restore_db.bat backups\rehablab_backup_2026-12-02_2000.sql
   ```

3. Escriba `SI` para confirmar. El script:
   - Saca antes un backup del estado actual, por si se equivocó de archivo.
   - Restaura todo en una sola operación: si algo falla, la base queda exactamente como estaba.
4. Inicie de nuevo con `scripts\start_rehablab.bat`.

---

## 10. Solución de problemas

### "El puerto 8000 ya está en uso" o la ventana se cierra al iniciar

RehabLab ya está corriendo, o quedó un proceso abierto. Ejecute `scripts\stop_rehablab.bat` y vuelva a iniciar.

Si persiste, vea qué programa usa el puerto:

```bat
netstat -ano | findstr :8000
tasklist /FI "PID eq NUMERO_DEL_FINAL_DE_LA_LINEA"
```

Lo mismo aplica al puerto `5173` del frontend.

### El backend no conecta con la base de datos

En la ventana *RehabLab API* aparecen errores como `connection refused` o `password authentication failed`.

1. **Verifique que PostgreSQL esté corriendo:** `Win + R` > `services.msc` > busque **postgresql-x64-18**. Debe decir *En ejecución*; si no, clic derecho > *Iniciar* y deje el *Tipo de inicio* en *Automático*.
2. **Revise `DATABASE_URL` en `backend\.env`:** usuario `vitalab`, la contraseña correcta, puerto `5432` y base `vitalab_db`. Si la contraseña tiene caracteres como `@`, `:` o `/`, cámbiela por una sin esos caracteres.
3. **Pruebe la conexión a mano:**

   ```bat
   "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U vitalab -d vitalab_db -h localhost -c "select 1"
   ```

### No se puede iniciar sesión

- **"Credenciales inválidas":** revise el correo completo y las mayúsculas de la contraseña.
- **Se olvidó una contraseña:** el administrador la restablece en **Administración › Usuarios › Contraseña**.
- **El administrador olvidó la suya (o su cuenta quedó desactivada):** en la máquina del laboratorio, doble clic en `scripts\reset_admin.bat`. Muestra los administradores, pide la contraseña nueva dos veces, reactiva la cuenta y deja el cambio en la auditoría.

- **La página carga, pero el login no responde o muestra un error de conexión:** el backend no está corriendo. Revise la ventana *RehabLab API*.
- **Todos tienen que volver a iniciar sesión de repente:** cambió la `SECRET_KEY` del `.env`. Es normal después de ese cambio.

### Otros computadores no abren la página

- Use la IP de la máquina (`ipconfig`), no `localhost`.
- Permita **Node.js** en el Firewall de Windows: Panel de control > Firewall de Windows Defender > *Permitir una aplicación…* > marque Node.js en *Privada*.
- Verifique que ambos equipos estén en la misma red.

### Error "debe ser dueño del tipo" o "must be owner of type" al aplicar una migración

El esquema se cargó como `postgres`. Corríjalo una sola vez: en pgAdmin 4, conectado como `postgres`, abra el *Query Tool* sobre `vitalab_db` y ejecute:

```sql
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT typname FROM pg_type WHERE typtype = 'e' AND typnamespace = 'public'::regnamespace LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO vitalab', t);
  END LOOP;
END $$;
```

### Los montos en Excel se ven con comas en vez de puntos

Los reportes usan el formato numérico de la configuración regional de Windows. Para ver `$1.250.000`: Configuración > Hora e idioma > Región > **Formato regional: Español (Colombia)**.
