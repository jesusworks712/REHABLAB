# RehabLab - Sistema de Gestion de Laboratorio Clinico

**Sistema integral de gestion para Rehabilitar Laboratorio Clinico S.A.S.** — Popayan, Cauca, Colombia.

RehabLab complementa el sistema operativo SKYLAB con capacidades de costeo por procedimiento, analisis de rentabilidad por contrato, gestion de proveedores, control de inventario inteligente y reportes gerenciales.

---

## Tabla de Contenidos

- [Caracteristicas principales](#caracteristicas-principales)
- [Stack tecnologico](#stack-tecnologico)
- [Arquitectura del proyecto](#arquitectura-del-proyecto)
- [Instalacion y configuracion](#instalacion-y-configuracion)
- [Uso](#uso)
- [Modulos del sistema](#modulos-del-sistema)
- [Roles y permisos](#roles-y-permisos)
- [Migraciones de base de datos](#migraciones-de-base-de-datos)
- [Seguridad](#seguridad)
- [Licencia](#licencia)

---

## Caracteristicas principales

### Inventario inteligente
- Control de lotes con politica **FEFO** (First Expired, First Out)
- Alertas automaticas de vencimiento, stock minimo y registros INVIMA
- Vista materializada de stock actual con costo promedio ponderado
- Semaforo visual de lotes por bodega/nevera
- Conteo fisico mensual con ajustes auditados

### Costeo y rentabilidad
- Recetas de consumo por procedimiento (codigo CUPS colombiano)
- Costeo de tres componentes: insumos directos + mano de obra + costos indirectos
- Registro de examenes con trazabilidad completa (lotes usados, costo real, tarifa vigente)
- Analisis de rentabilidad por contrato y por EPS

### Gestion de proveedores y compras
- Calificacion automatica de proveedores (ultimos 12 meses)
- Incidentes de calidad/oportunidad con catalogo SKYLAB (15 codigos PROV)
- Evidencia fotografica adjunta a incidentes (JPG, PNG, WEBP, PDF)
- Pedidos de compra con flujo de aprobacion (borrador, pendiente, aprobado, enviado, recibido)
- Pedido sugerido automatico basado en estadistica de consumo
- Recepcion parcial/total con creacion automatica de lotes

### Produccion y estadistica
- Importacion de produccion desde Enterprise (Cubo y formato plano)
- Portafolio por examen y plan de compras proyectado
- Conciliacion mensual (esperado vs real) con acta de hallazgos en PDF
- Cierre de periodos contables

### Operacion de bodega
- Solicitudes de reactivos (bacteriologo a bodega)
- Traslados entre bodegas/secciones con confirmacion
- Kardex personal por bacteriologo (formato AD-LAB-FOK-01)
- Control de temperaturas de neveras (planilla AM/PM)
- Sistema de avisos internos con escalamiento
- Gestion de facturas con archivo adjunto

### Reportes y auditoria
- Reportes Excel exportables: inventario, movimientos, rentabilidad, vencimientos, trazabilidad
- Reportes gerenciales: produccion, rentabilidad por EPS, comparativo mensual, consumo por seccion
- Auditoria completa con busqueda de texto completo (indice GIN)
- Mapa del sistema con flujos de trabajo y actividad por rol

---

## Stack tecnologico

| Capa | Tecnologia |
|------|-----------|
| **Backend** | Python 3.12, FastAPI (async), SQLAlchemy 2.0, asyncpg |
| **Base de datos** | PostgreSQL 16+ |
| **Frontend** | React 18, TypeScript, Tailwind CSS, Vite |
| **Autenticacion** | JWT con bcrypt |
| **Reportes** | openpyxl (Excel), reportlab (PDF) |
| **Contenedores** | Docker Compose (desarrollo) |

---

## Arquitectura del proyecto

```
vitalab/
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/   # Endpoints REST por modulo
│   │   ├── core/               # Configuracion, database, seguridad
│   │   ├── models/             # Modelos SQLAlchemy ORM
│   │   ├── schemas/            # Schemas Pydantic (validacion)
│   │   ├── services/           # Logica de negocio
│   │   ├── mapa/               # Flujos del mapa del sistema
│   │   └── utils/              # Utilidades (fechas, Excel, Kardex)
│   ├── tests/                  # Pruebas unitarias e integracion
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/         # Componentes React reutilizables
│   │   ├── pages/              # Paginas/rutas de la aplicacion
│   │   ├── hooks/              # Custom hooks
│   │   ├── services/           # Cliente HTTP y APIs
│   │   ├── lib/                # Utilidades y permisos
│   │   └── types/              # Tipos TypeScript
│   └── vite.config.ts
├── database/
│   ├── schema.sql              # Esquema completo (base nueva)
│   ├── migrations/             # 001-019: SQL incremental
│   └── seed_demo.py            # Datos de demostracion
├── scripts/                    # Arranque, parada, backups
├── docs/                       # Documentacion e instalacion
└── docker-compose.yml
```

---

## Instalacion y configuracion

### Requisitos previos

- Python 3.12+
- PostgreSQL 16+
- Node.js 18+
- Git

### Opcion 1: Docker Compose (desarrollo)

```bash
git clone https://github.com/jesusworks712/REHABLAB.git
cd REHABLAB
docker-compose up -d
```

La aplicacion estara disponible en:
- **API:** http://localhost:8000
- **Frontend:** http://localhost:5173

### Opcion 2: Instalacion manual

#### Base de datos

```bash
# Crear usuario y base de datos
psql -U postgres -c "CREATE USER vitalab WITH PASSWORD 'vitalab_dev';"
psql -U postgres -c "CREATE DATABASE vitalab_db OWNER vitalab;"
psql -U vitalab -d vitalab_db -f database/schema.sql
```

#### Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # Linux/Mac
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

#### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Opcion 3: Maquina del laboratorio (Windows)

Consultar la guia completa en [`docs/INSTALACION.md`](docs/INSTALACION.md).

```bat
scripts\start_rehablab.bat     :: Inicia API + web
scripts\stop_rehablab.bat      :: Detiene ambos servicios
scripts\backup_db.bat          :: Backup automatico
scripts\reset_admin.bat        :: Restablecer admin
```

---

## Uso

### Primer inicio

Al iniciar por primera vez sin usuarios en la base de datos, el primer usuario registrado se convierte automaticamente en administrador.

### Documentacion de la API

La documentacion interactiva (Swagger) esta disponible en:

```
http://localhost:8000/docs
```

### Backups

```bat
:: Crear backup
scripts\backup_db.bat

:: Restaurar backup
scripts\restore_db.bat backups\rehablab_backup_2026-12-10_0800.sql
```

---

## Modulos del sistema

| Modulo | Descripcion | Ruta API |
|--------|------------|----------|
| Autenticacion | Login JWT, cambio de contrasena | `/api/v1/auth` |
| Productos | Catalogo de reactivos e insumos | `/api/v1/products` |
| Lotes | Gestion FEFO, entradas, vencimientos | `/api/v1/lots` |
| Inventario | Movimientos, stock, kardex | `/api/v1/inventory` |
| Procedimientos | Examenes CUPS, recetas de consumo | `/api/v1/procedures` |
| Costeo | Costos indirectos, registro de examenes | `/api/v1/costing` |
| Contratos | EPS/aseguradoras, tarifas, rentabilidad | `/api/v1/contracts` |
| Proveedores | CRUD, incidentes, evidencia fotografica | `/api/v1/suppliers` |
| Pedidos | Flujo completo con aprobacion | `/api/v1/purchase-orders` |
| Produccion | Importacion Enterprise, estadistica | `/api/v1/production` |
| Enterprise | Integracion con Enterprise/Cubo | `/api/v1/enterprise` |
| Conciliacion | Esperado vs real, acta PDF | `/api/v1/reconciliation` |
| Conteo fisico | Inventario mensual con ajustes | `/api/v1/physical-counts` |
| Solicitudes | Reactivos de bodega | `/api/v1/requests` |
| Traslados | Entre bodegas/secciones | `/api/v1/transfers` |
| Temperaturas | Control de neveras AM/PM | `/api/v1/temperatures` |
| Avisos | Notificaciones internas | `/api/v1/notices` |
| Facturas | Archivo de facturas | `/api/v1/invoices` |
| Kardex | Kardex personal del bacteriologo | `/api/v1/kardex` |
| Reportes | Excel y gerenciales | `/api/v1/reports` |
| Auditoria | Log completo con busqueda | `/api/v1/audit` |
| Dashboard | KPIs y resumen ejecutivo | `/api/v1/dashboard` |
| Mapa | Flujos y actividad del sistema | `/api/v1/mapa` |
| Equipos | Equipos por seccion | `/api/v1/equipment` |
| Carga masiva | Productos, recetas, lotes | `/api/v1/bulk` |

---

## Roles y permisos

El sistema maneja 8 roles con permisos diferenciados:

| Rol | Descripcion | Acceso principal |
|-----|------------|-----------------|
| `admin` | Administrador del sistema | Acceso total |
| `coordinador` | Coordinadora del laboratorio | Gestion completa excepto usuarios |
| `auxiliar` | Auxiliar de bodega | Movimientos, recetas, recepcion |
| `compras` | Area de compras | Proveedores, pedidos |
| `gerencia` | Gerencia | Dashboard, reportes, rentabilidad |
| `auditor` | Auditor | Auditoria, reportes, mapa |
| `bacteriologo` | Bacteriologo | Kardex personal, solicitudes |
| `estadistica` | Estadistica | Enterprise, produccion, pedidos borrador |

---

## Migraciones de base de datos

El proyecto usa migraciones SQL incrementales (sin Alembic):

```
database/migrations/
├── 001_fefo_excluir_vencidos.sql
├── 002_procedure_logs.sql
├── ...
├── 018_movimientos_detallados.sql
└── 019_incident_evidence.sql
```

Para verificar cuales migraciones estan aplicadas:

```bat
scripts\estado_migraciones.bat
```

Para aplicar una migracion pendiente:

```bash
psql -U vitalab -d vitalab_db -f database/migrations/019_incident_evidence.sql
```

---

## Seguridad

- Autenticacion JWT con tokens firmados
- Contrasenas hasheadas con bcrypt
- Control de acceso basado en roles (RBAC) en cada endpoint
- Auditoria completa de todas las acciones
- Validacion de entrada con Pydantic
- Proteccion contra inyeccion SQL via ORM
- Sin exposicion a internet (despliegue local)

> **Importante:** Este repositorio no contiene credenciales, claves secretas ni datos reales del laboratorio. Las variables sensibles se manejan mediante archivos `.env` que estan excluidos del control de versiones.

---

## Contexto regulatorio

El laboratorio opera bajo los estandares de habilitacion del Ministerio de Salud de Colombia (Resolucion 3100 de 2019). El sistema esta disenado para facilitar el cumplimiento de:

- Trazabilidad de insumos y reactivos
- Control de lotes y vencimientos (INVIMA)
- Registro de examenes con procedimientos CUPS
- Auditoria de acciones para inspeccion

---

## Relacion con SKYLAB

RehabLab **no reemplaza** SKYLAB (skylab.colsanitas.com). Lo complementa con:

- Costeo por procedimiento (SKYLAB no lo hace)
- Analisis de rentabilidad por contrato/EPS
- Reportes gerenciales avanzados
- Alertas inteligentes de abastecimiento
- Mapa de flujos operativos

El campo `skylab_code` en productos y el catalogo de incidentes SKYLAB permiten la referencia cruzada entre ambos sistemas.

---

## Licencia

Proyecto privado desarrollado para **Rehabilitar Laboratorio Clinico S.A.S.**  
Todos los derechos reservados.

---

<p align="center">
  <strong>RehabLab</strong> — Inteligencia para el laboratorio clinico<br>
  <em>Rehabilitar Laboratorio Clinico S.A.S. — Popayan, Cauca, Colombia</em>
</p>
