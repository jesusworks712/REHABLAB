# RehabLab

**Sistema integral de gestion para Rehabilitar Laboratorio Clinico S.A.S.** — Popayan, Cauca, Colombia.

Inventario por lotes con FEFO, costeo por procedimiento CUPS, rentabilidad por contrato, gestion de proveedores y compras, operacion de bodega, produccion desde Enterprise, y reportes gerenciales.

---

## Tabla de contenidos

- [Stack tecnologico](#stack-tecnologico)
- [Arquitectura](#arquitectura)
- [Instalacion](#instalacion)
- [Modulos](#modulos)
- [Roles y permisos](#roles-y-permisos)
- [Base de datos](#base-de-datos)
- [Seguridad](#seguridad)
- [Contexto regulatorio](#contexto-regulatorio)

---

## Stack tecnologico

| Capa | Tecnologia |
|------|-----------|
| Backend | Python 3.12, FastAPI (async), SQLAlchemy 2.0, asyncpg |
| Base de datos | PostgreSQL 16+ |
| Frontend | React 18, TypeScript, Tailwind CSS, Vite 6 |
| Autenticacion | JWT (PyJWT) con bcrypt |
| Reportes | openpyxl (Excel), reportlab (PDF) |
| Contenedores | Docker Compose (solo desarrollo) |

**Frontend:** code splitting con `React.lazy()` (55+ paginas), vendor chunks separados (react, recharts, react-query). ESLint 10 con flat config. Fuente IBM Plex Sans autoalojada. Esqueletos de carga, `ConfirmModal`, accesibilidad (`focus-visible`, `prefers-reduced-motion`).

---

## Arquitectura

```
rehalab/
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/   # Endpoints REST por modulo
│   │   ├── core/               # Configuracion, database, seguridad
│   │   ├── models/             # Modelos SQLAlchemy ORM
│   │   ├── schemas/            # Schemas Pydantic (validacion)
│   │   ├── services/           # Logica de negocio
│   │   ├── mapa/               # Flujos del mapa del sistema
│   │   └── utils/              # Fechas (Bogota), Excel, Kardex, PDF
│   ├── tests/                  # pytest: unitarias e integracion
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/         # Componentes React por modulo
│   │   ├── pages/              # 55+ paginas (lazy-loaded)
│   │   ├── hooks/              # Custom hooks
│   │   ├── services/           # Cliente HTTP y APIs
│   │   ├── lib/                # Permisos, utilidades, tema de graficas
│   │   └── types/              # Tipos TypeScript
│   ├── eslint.config.js        # ESLint 10 flat config
│   └── vite.config.ts
├── database/
│   ├── schema.sql              # Esquema completo (base nueva)
│   ├── migrations/             # 001-033: SQL incremental
│   ├── estado_migraciones.sql  # Marcas de migraciones aplicadas
│   └── seed_demo.py            # Datos de demostracion
├── scripts/                    # Arranque, parada, backups, reset
├── docs/INSTALACION.md         # Guia para la maquina Windows
└── docker-compose.yml
```

---

## Instalacion

### Requisitos

- Python 3.12+
- PostgreSQL 16+
- Node.js 18+

### Docker Compose (desarrollo)

```bash
docker-compose up -d
```

API en http://localhost:8000, frontend en http://localhost:5173.

### Instalacion manual

```bash
# Base de datos
psql -U postgres -c "CREATE USER vitalab WITH PASSWORD 'vitalab_dev';"
psql -U postgres -c "CREATE DATABASE vitalab_db OWNER vitalab;"
psql -U vitalab -d vitalab_db -f database/schema.sql

# Backend
cd backend
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt
uvicorn app.main:app --port 8000

# Frontend
cd frontend
npm install
npm run dev
```

### Maquina del laboratorio (Windows)

Ver [`docs/INSTALACION.md`](docs/INSTALACION.md).

```bat
scripts\start_rehablab.bat     :: Inicia API + web
scripts\stop_rehablab.bat      :: Detiene ambos servicios
scripts\backup_db.bat          :: Backup (conserva 30)
scripts\restore_db.bat FILE    :: Restaurar backup
scripts\reset_admin.bat        :: Restablecer admin
scripts\estado_migraciones.bat :: Migraciones aplicadas
```

Al iniciar sin usuarios, el primero registrado queda como administrador.

Documentacion interactiva (Swagger): http://localhost:8000/docs

---

## Modulos

Prefijo de API: `/api/v1`

### Inventario

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Productos | `/products` | Catalogo de reactivos e insumos, secciones, recetas |
| Lotes | `/lots` | FEFO, entradas, control de vencimiento |
| Inventario | `/inventory` | Movimientos (salida FEFO, entradas, ajustes), stock, kardex |
| Conteo fisico | `/physical-counts` | Inventario mensual por bodega/nevera, ajustes auditados |
| Semaforo | Solo frontend | Lotes por color y bodega, hoja de conteo imprimible |
| Catalogos | `/catalogs` | Unidades, bodegas, proveedores, tipos de incidente |

### Costeo y rentabilidad

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Procedimientos | `/procedures` | Examenes CUPS, recetas de consumo |
| Costeo | `/costing` | Costos indirectos, volumen mensual |
| Registro de examenes | `/procedure-logs` | Registro con trazabilidad (lotes, costo real, tarifa) |
| Contratos | `/contracts` | EPS/aseguradoras, tarifas, rentabilidad, tendencia |

### Proveedores y compras

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Proveedores | `/suppliers` | CRUD, calificacion, incidentes con evidencia, historial |
| Pedidos de compra | `/purchase-orders` | Flujo borrador a recibido, recepcion parcial/total |
| Pedidos sedes | `/site-orders` | Pedidos internos entre sedes del laboratorio |

### Produccion y estadistica

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Produccion | `/production` | Importacion del Cubo, estadistica, pedido sugerido |
| Enterprise | `/enterprise` | Importacion Enterprise (Cubo y plano), portafolio, plan de compras |
| Conciliacion | `/reconciliation` | Esperado vs real, acta de hallazgos en PDF |
| Periodos | `/periods` | Cierre/reapertura mensual |

### Operacion de bodega

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Solicitudes | `/requests` | Bacteriologo pide reactivos a bodega |
| Traslados | `/transfers` | Entre bodegas/secciones con confirmacion |
| Kardex | `/kardex` | Kardex personal del bacteriologo (formato AD-LAB-FOK-01) |
| Temperaturas | `/temperatures` | Planilla AM/PM de neveras |
| Avisos | `/notices` | Notificaciones internas con escalamiento |
| Facturas | `/invoices` | Archivo de facturas (PDF/JPG/PNG/WEBP) |

### Reportes y sistema

| Modulo | Ruta | Descripcion |
|--------|------|-------------|
| Reportes | `/reports` | Excel: inventario, movimientos, rentabilidad, vencimientos, trazabilidad, consumo por seccion, FPI, valoracion |
| Dashboard | `/dashboard` | KPIs, alertas, tendencias, timeline de vencimientos |
| Alertas | `/alerts` | Vencimiento, stock minimo, INVIMA, contratos |
| Auditoria | `/audit` | Log con busqueda de texto completo (indice GIN) |
| Mapa | `/mapa` | Roles, flujos de trabajo y actividad por rol/persona |
| Equipos | `/equipment` | Equipos por seccion y procedimientos |
| Carga masiva | `/bulk` | Productos, procedimientos, recetas, stock inicial |
| Usuarios | `/users` | CRUD de usuarios (solo admin) |
| Configuracion | `/settings` | Secciones, bodegas, unidades, parametros |

---

## Roles y permisos

9 roles con permisos diferenciados. Constantes `ROLES_*` en `app/api/deps.py`; frontend en `src/lib/permissions.ts`.

| Rol | Descripcion | Inicio |
|-----|------------|--------|
| `admin` | Administrador del sistema | Dashboard |
| `coordinador` | Coordinadora del laboratorio | Dashboard |
| `auxiliar` | Auxiliar de bodega | Productos |
| `compras` | Area de compras | Pedidos |
| `gerencia` | Gerencia | Dashboard |
| `auditor` | Auditor | Auditoria |
| `bacteriologo` | Bacteriologo | Kardex |
| `estadistica` | Estadistica (importa Enterprise) | Produccion |
| `visor_bodega` | Visor de solo lectura de bodega | Inventario |

Permisos clave:
- **Dashboard:** admin, coordinador, gerencia
- **Movimientos e inventario:** admin, coordinador, auxiliar
- **Pedidos:** admin, coordinador, compras, estadistica (borrador); aprobar: admin, coordinador
- **Reportes gerenciales:** admin, coordinador, gerencia, auditor
- **Auditoria:** admin, auditor
- **Informacion financiera:** admin, coordinador, gerencia, auditor
- **Importar Enterprise:** admin, coordinador, estadistica
- **Usuarios:** solo admin

---

## Base de datos

PostgreSQL (`vitalab_db`, usuario `vitalab`). Sin Alembic: migraciones SQL en `database/migrations/`.

**33 migraciones** (001-033):

| Rango | Contenido |
|-------|-----------|
| 001-004 | FEFO, overhead, contratos, alertas, severidad |
| 005 | Proveedores, pedidos de compra, auditoria |
| 006 | Bacteriologo, Kardex, equipos, produccion, traslados, carga masiva |
| 007-008 | Incidentes de proveedor, catalogo de tipos |
| 009-011 | Importacion Enterprise (Cubo, portafolio, hoja plana) |
| 012 | Conteo fisico |
| 013 | Auditoria de flujos (`event_type`, mapa del sistema) |
| 014-015 | Bodega: solicitudes, temperaturas, avisos, facturas |
| 016-019 | Respuestas, borradores, movimientos detallados, evidencia |
| 020-022 | Presentacion en items, tasa de impuesto, avisos de pedido |
| 023-026 | Soporte tecnico, mensajes, ambiente de secciones |
| 027-029 | Kardex/conteo sync, rol visor_bodega, prioridad de soporte |
| 030-032 | Modo inventario por seccion, avisos bodega, FEFO con bloqueo |
| 033 | Pedidos sedes (site_orders, sites, site_products) |

Verificar estado: `scripts\estado_migraciones.bat`

Aplicar una migracion:
```bash
psql -U vitalab -d vitalab_db -f database/migrations/033_site_orders.sql
```

### Tablas principales

- **products / lots / inventory_movements**: catalogo, lotes FEFO, trazabilidad
- **procedures / procedure_recipes**: examenes CUPS y recetas de consumo
- **procedure_logs / procedure_consumption_detail**: registro real con costo y lotes usados
- **contracts / contract_procedure_rates**: contratos EPS con tarifas pactadas
- **suppliers / supplier_incidents / incident_types**: proveedores y calificacion
- **purchase_orders / purchase_order_items**: pedidos con flujo de aprobacion
- **audit_log**: todas las acciones, con busqueda de texto completo
- **mv_current_stock**: vista materializada de stock actual

---

## Seguridad

- JWT con PyJWT, tokens de 8 horas
- Contrasenas hasheadas con bcrypt (minimo 8 caracteres)
- RBAC en cada endpoint
- Auditoria completa de todas las acciones con IP y navegador
- Validacion de entrada con Pydantic
- ORM (sin SQL crudo concatenado)
- `.env` excluido del repositorio
- Sin exposicion a internet (despliegue local)

---

## Contexto regulatorio

El laboratorio opera bajo los estandares de habilitacion del Ministerio de Salud de Colombia (Resolucion 3100 de 2019):

- Trazabilidad de insumos y reactivos por lote
- Control de vencimientos de lotes y registros INVIMA
- Registro de examenes con procedimientos CUPS
- Auditoria de acciones para inspeccion

---

## Reglas de negocio clave

- **FEFO:** los lotes se descartan por orden de vencimiento; lotes vencidos no se consumen
- **Costeo:** insumos directos + mano de obra + costos indirectos
- **Rentabilidad:** tarifa pactada del contrato menos costo total (calculada al registrar, no despues)
- **Stock util:** lotes disponibles no vencidos ni por vencer en < 30 dias
- **Calificacion de proveedor:** 5 menos pesos de incidentes en 12 meses (resueltos cuentan la mitad)
- **Periodo cerrado:** bloquea movimientos, entradas, examenes, recepciones, Kardex, traslados
- **Fechas:** siempre en hora de Colombia; montos en COP sin decimales

---

<p align="center">
  <strong>RehabLab</strong> — Inteligencia para el laboratorio clinico<br>
  <em>Rehabilitar Laboratorio Clinico S.A.S. — Popayan, Cauca</em>
</p>
