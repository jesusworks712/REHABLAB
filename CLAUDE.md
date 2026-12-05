# RehabLab - Sistema de Gestión de Laboratorio Clínico

## Contexto del proyecto

Sistema para **Rehabilitar Laboratorio Clínico S.A.S.** en Popayán, Cauca, Colombia. El laboratorio ya usa SKYLAB (skylab.colsanitas.com) para inventario operativo. RehabLab complementa SKYLAB con lo que este no hace: costeo por procedimiento, análisis de rentabilidad por contrato y reportes gerenciales.

**Nombre:** el nombre visible es **RehabLab** (antes VitaLab). Los nombres técnicos NO cambian: base `vitalab_db`, usuario `vitalab`, carpeta `vitalab/`, claves internas (`vitalab_token`, etc.). En Excel el encabezado es `APP_NAME` de `app/utils/excel.py` + el `lab_name` de `system_config`.

**Despliegue:** corre LOCAL en una máquina virtual Windows del laboratorio (sin nube, dominio, HTTPS ni Docker en producción). Arranque, parada y backups con `scripts/`; guía en `docs/INSTALACION.md`.

La coordinadora del laboratorio es **María del Pilar Pabón**. Sus tres necesidades urgentes: evitar desabastecimiento, evitar pérdidas por vencimiento, y saber cuánto cuesta cada examen vs cuánto le pagan.

## Stack tecnológico

- **Backend:** Python 3.12 + FastAPI (async)
- **Base de datos:** PostgreSQL 16+ (nombre: `vitalab_db`, usuario: `vitalab`). Local: PostgreSQL 18 en `C:\Program Files\PostgreSQL\18\bin` (psql no está en el PATH)
- **ORM:** SQLAlchemy 2.0 con asyncpg
- **Frontend:** React + TypeScript + Tailwind CSS + Vite
- **Auth:** JWT con bcrypt
- **Contenedores:** Docker Compose

## Estructura del proyecto

```
vitalab/
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/   # Endpoints por módulo
│   │   ├── core/               # Config, database, security
│   │   ├── models/             # SQLAlchemy ORM models
│   │   ├── schemas/            # Pydantic schemas
│   │   ├── services/           # Lógica de negocio
│   │   └── utils/              # dates.py (hora de Bogotá), excel.py (reportes)
│   ├── tests/                  # pytest (pytest.ini): unit/ y integration/ (contra la base de desarrollo en una transacción que SIEMPRE se revierte; test_inventario_flujos.py = FEFO, pedido, traslado, conteo, exámenes)
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── components/         # Componentes React por módulo
│   │   ├── pages/              # Páginas/rutas
│   │   ├── hooks/              # Custom hooks
│   │   ├── services/api.ts     # Cliente HTTP centralizado (labApi.ts: módulos de la migración 006)
│   │   ├── types/index.ts      # Tipos TypeScript (lab.ts, purchasing.ts)
│   │   └── styles/
│   ├── package.json
│   └── vite.config.ts
├── database/
│   ├── schema.sql              # Esquema completo PostgreSQL (base nueva)
│   ├── migrations/             # 001–015: SQL para bases ya creadas (no se usa Alembic; no hay carpeta alembic/)
│   └── seed_demo.py            # Datos de demostración (idempotente)
├── scripts/                    # start/stop_rehablab.bat, backup_db/restore_db (.bat y .sh), reset_admin.bat (usa backend/reset_admin.py), estado_migraciones.bat (cuáles faltan; marcas en database/estado_migraciones.sql: agregar la de cada migración nueva)
├── backups/                    # Backups SQL (los crea backup_db; no se versionan)
├── docs/INSTALACION.md         # Instalación en la máquina Windows del laboratorio
├── docker-compose.yml          # Solo desarrollo

└── CLAUDE.md                   # Este archivo
```

## Base de datos — tablas principales

- **products**: catálogo de reactivos e insumos (con código SKYLAB, registro INVIMA, sección del lab)
- **lots**: lotes con precio, vencimiento, proveedor. Se descartan con FEFO (First Expired, First Out)
- **inventory_movements**: cada entrada y salida — corazón de la trazabilidad
- **procedures**: exámenes identificados por código CUPS colombiano
- **procedure_recipes**: receta de consumo — qué insumos y cuánto por cada examen
- **contracts**: contratos con EPS/aseguradoras
- **contract_procedure_rates**: tarifa pactada por procedimiento en cada contrato
- **procedure_logs**: registro de cada examen realizado con su costeo calculado
- **procedure_consumption_detail**: qué lote específico se usó en cada examen
- **overhead_costs**: costos indirectos y mano de obra
- **alerts**: alertas de vencimiento de lotes, stock mínimo, INVIMA y contratos (`contract_id`)
- **audit_log**: log de todas las acciones, con IP, navegador, `user_email` y `description` (texto legible en español, búsqueda de texto completo con índice GIN `spanish`)
- **suppliers**: proveedores (id INT, `code` PROV-001…, `business_name` = empresa, `contact_name`, NIT, tiempo de entrega)
- **supplier_products**: catálogo del proveedor (producto, precio, referencia; un pedido solo admite productos de este catálogo)
- **supplier_incidents**: incidentes de calidad/entrega (opcional `lot_id`, `order_id`), resolución; alimentan la calificación. Migración 007: `evidence`, `corrective_action`, `due_date`, `responsible`. Migración 008: `incident_type_id` → `incident_types` (obligatorio en los nuevos); la columna antigua `incident_type` se conserva y en los nuevos guarda la categoría en minúscula (`oportunidad`, `calidad`). Los incidentes antiguos se enlazaron con su código solo si la correspondencia era clara; los demás salen como "Sin código SKYLAB"
- **incident_types** (008, modelo `IncidentType` en `lab.py`): catálogo oficial de SKYLAB, 15 códigos PROV0000–PROV8012 con categoría (Oportunidad, Calidad, Ninguno), sub criterio y observaciones. PROV0000 ("No presenta incidentes") no se puede registrar como incidente
- **purchase_orders** / **purchase_order_items**: pedidos de compra (ENUM `order_status`: borrador, pendiente_aprobacion, aprobado, enviado, parcialmente_recibido, recibido, cancelado), número PO-AAAA-NNNN, `tax_rate`, `quantity_received`, `sent_at`/`sent_by`. `lots.purchase_order_item_id` enlaza el lote recibido
- **system_config**: configuración; `monthly_exam_volume` = exámenes estimados por mes (reparto de indirectos)

Migración 006 (modelos en `app/models/lab.py`):
- **products.monthly_controls** (controles/validaciones por mes) y **products.units_per_presentation** (rendimiento) alimentan la estadística; **lab_sections.responsible_user_id**
- **bacteriologist_sections**: secciones de cada bacteriólogo (definen los productos de su Kardex)
- **kardex_entries**: Kardex personal (ingreso, salida, devolución por día). No mueve inventario; se anula con motivo (`voided_at`, `void_reason`), nunca se borra
- **lab_equipment** / **equipment_procedures**: equipos por sección y los CUPS que procesan
- **accounting_periods**: cierre mensual (abierto, cerrado, reabierto con motivo)
- **production_imports** / **production_records**: producción del Cubo de Enterprise por mes; CUPS sin procedimiento quedan sin `procedure_id` ("Pendiente de validar")
- **ordering_statistics**: estadística de pedido por mes destino y producto (UNIQUE `calculated_for_period, product_id`)
- **monthly_reconciliations**: esperado vs real por período y producto, con justificación (UNIQUE `period_id, product_id`)
- **section_transfers**: traslados entre bodegas/secciones (ENUM `transfer_status`: pendiente, confirmado, rechazado). Movimientos `traslado_salida`/`traslado_entrada`. Unicidad de lotes: `uq_lot_product_warehouse` (producto, lote, bodega) NULLS NOT DISTINCT

Migración 009 (Enterprise, integrada a las tablas existentes, sin tablas paralelas): **lab_sections.enterprise_name** (texto del área en Enterprise, p. ej. "QUIM QUIMICA"; 18 áreas sembradas, las nuevas las crea la importación), **procedures.needs_review** (CUPS creado solo al importar), **production_imports** `source` ('cubo'|'enterprise'), `enterprise_format`, `enterprise_user`, `start_date`/`end_date`, totales y `sheets` (JSONB), **production_records** `orders` y `patient_price` (lo que pagaron los pacientes; NO es tarifa, no va en `unit_price`). Rol nuevo `estadistica`.
Migración 010: **production_imports.voided_at/voided_by/void_reason** (anular = no cuenta en ningún cálculo; TODA consulta de producción importada filtra `voided_at IS NULL`; reemplazar un mes desde Enterprise anula la anterior), **procedures.monthly_controls** (controles por mes del EXAMEN, en pruebas; los del reactivo siguen en `products.monthly_controls`) y **procedures.main_product_id** (reactivo principal del plan de compras; NULL = el insumo obligatorio de la receta que más pesa en el costo por prueba).
Migración 011: `enterprise_format` admite `'PLANO'` (hoja plana ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS; sin fechas, órdenes ni precio: `orders`/`patient_price` quedan NULL = "no informado").
Migración 012 (conteo físico, modelos `PhysicalCount`/`PhysicalCountItem` en `lab.py`): usa las tablas **physical_inventories** (una por bodega o nevera y fecha; `en_proceso` → `finalizado`, un solo conteo en proceso por bodega, `closed_at/closed_by`) y **physical_inventory_items** (un renglón por lote con existencias al abrir: `system_quantity`, `counted_quantity` NULL = sin contar, `difference` generada, `unit_cost`, `notes` = justificación, `adjustment_applied/adjusted_at/adjusted_by`).
Migración 013 (mapa del sistema): **audit_log** gana `event_type` (solicitud, aprobacion, devolucion, recepcion, entrega, incidente, resolucion), `target_user_id`, `target_role` y `section_id` (índice parcial `idx_audit_flow`). Las llenan `purchase_order_service` (submit/approve/reject/receive), `transfer_service` (crear/confirmar/rechazar) y `supplier_service` (incidente/resolución) vía `registrar_auditoria(..., event_type=, target_user_id=, target_role=, section_id=)`. Lo histórico sin destino deducible queda NULL.
Migración 014 (bodega, entrevista a Jair; modelos en `lab.py`): **reagent_requests** (SOL-0001; `pendiente` → `entregada`/`rechazada` con motivo, o `cancelada` por quien pidió), **reagent_request_items** (un renglón por producto, `delivered_quantity`), **reagent_request_deliveries** (lote, cantidad, `movement_id`, `kardex_entry_id`) y **storage_temperature_logs** (una lectura por bodega, día y turno `am`=7 a. m./`pm`=2 p. m.; guarda el rango de la bodega; fuera de rango exige `action_taken`; se corrige con motivo, no se borra).
Migración 015 (bodega 2.ª parte: entrevista a Jair actualizada y Kardex real de Luis Palencia; modelos `PurchaseInvoice`/`SupplyNotice` en `lab.py`): **supply_notices** (avisos `por_agotarse` bacteriólogo → bodega, `faltante` bodega → coordinador+estadistica (importante), `factura` automático; `target_roles` TEXT[] fijado por tipo en `notice_service.DESTINOS`; abierto → atendido con respuesta; escalar crea un `faltante` con `parent_id`), **purchase_invoices** (archivo PDF/JPG/PNG/WEBP ≤ 10 MB en BYTEA diferido, para que entre en los backups; opcional `purchase_order_id`), **lots.arrival_temperature**, **products.product_type** (reactivo, reactivo_auxiliar, control, calibrador, diluyente, solucion_lavado, insumo; NULL = sin clasificar) y **products.risk_class**.

Funciones SQL clave:
- `consume_product_fefo()`: descuenta inventario priorizando lotes que vencen primero
- `calculate_procedure_cost()`: calcula costo estimado de un procedimiento según receta
- `vw_profitability`: tarifa vigente vs costo promedio por contrato (sin fechas: solo la usan los endpoints antiguos `/costing/profitability`; la rentabilidad real sale de `procedure_logs`)
- `vw_expiring_lots`: lotes próximos a vencer con valor en riesgo
- `mv_current_stock`: vista materializada de stock actual con costo promedio ponderado

## API — endpoints

Prefijo: `/api/v1`

Todas las rutas exigen JWT excepto `POST /auth/login` y `GET /health`. Los endpoints solo
reciben la petición y llaman a `app/services/`; los roles se validan con las constantes de
`app/api/deps.py`.

| Módulo | Ruta base | Qué hace |
|--------|-----------|----------|
| Auth | `/auth` | Login, `/me`, `/logout` (auditado), `/change-password`, registro (solo admin; sin usuarios en la BD, el primero queda admin) |
| Products | `/products` | CRUD productos (borrado lógico), secciones, `/{id}/recipes` |
| Lots | `/lots` | Lotes en orden FEFO, entrada de lote (registra el movimiento), `POST /check-expiration` |
| Inventory | `/inventory` | Movimientos (salida FEFO, entradas, ajustes), stock, kardex con fechas |
| Catalogs | `/catalogs` | Unidades, bodegas, proveedores, `/incident-types` (catálogo SKYLAB agrupado por categoría) |
| Procedures | `/procedures` | CRUD CUPS, receta (`/{id}/recipe`, `/recipe-items/{id}`), `/{id}/cost` |
| Costing | `/costing` | Costos indirectos (`/overhead`), volumen mensual (`/settings`), exámenes (`/exams`, antiguo: lo usa el modal de la página de procedimiento) |
| Procedure logs | `/procedure-logs` | Registro de exámenes: `POST /` (hasta 50), `POST /batch` (hasta 200, un registro por examen), `POST /preview`, `GET /` con filtros, `GET /{id}` con consumo por lote |
| Contracts | `/contracts` | CRUD contratos, tarifas (`/{id}/rates`, `/rates/{id}`), `/{id}/profitability`, `/{id}/exams`, `/{id}/trend` |
| Dashboard | `/dashboard` | `/overview` (todo en una petición), KPIs, top procedimientos, distribución de costos, rentabilidad global, pérdidas, tendencias |
| Alerts | `/alerts` | Listado con filtros, `/summary`, `POST /generate` (todas), resolver con notas |
| Reports | `/reports` | Excel: `inventory`, `movements`, `profitability`, `expiring`, `costs`, `purchase-suggestions`, `exam-traceability`, `audit-log`, `exam-history`. Gerenciales (`format=json` en pantalla o `xlsx`): `production`, `eps-profitability`, `monthly-comparison` (`months=AAAA-MM` repetido), `supply-consumption` — en `management_report_service.py` |
| Suppliers | `/suppliers` | Listado con búsqueda y calificación, detalle (productos, pedidos, incidentes, estadísticas), CRUD, `/{id}/products`, `/{id}/incidents`, `PUT /incidents/{id}` (resolver) |
| Purchase orders | `/purchase-orders` | `POST /generate` (desde la sugerencia de pedidos), CRUD de borradores, `/{id}/submit`, `/approve`, `/reject` (vuelve a borrador con motivo), `/receive` (parcial o total; crea lotes; `incident` opcional = incidente SKYLAB asociado al pedido, en la misma transacción), `/cancel`, `/{id}/download` (Excel) |
| Audit | `/audit` | Log con `q` (texto completo), categoría, entidad (`entity_type`+`entity_id`), acción, usuario, fechas; `/scope` (categorías del rol), `/users`, `/export` (Excel) |
| Kardex | `/kardex` | `/my-entries` (cuadrícula del mes; `user_id` solo admin/coord; el bacteriólogo ve todos los productos de sus secciones, agrupados por `product_type`, con lotes en su poder estimados FEFO), `/export` (Excel con el formato del laboratorio AD-LAB-FOK-01, `app/utils/kardex_excel.py`), `/products`, `/products/{id}/lots`, `POST /entry`, `/entries/{id}/void`, `/bacteriologists`, `/summary/{user_id}`, `/reconciliation/{month}/{year}` (Kardex vs salidas) |
| Periods | `/periods` | Lista (12 meses + existentes), `/current`, `/close/{y}/{m}` (solo meses terminados), `/reopen/{y}/{m}` (admin, motivo) |
| Production | `/production` | `/import/preview` y `/import` (multipart: file, year, month, replace), `/imports`, `/summary/{y}/{m}`, `/trend`, `/statistics?period=AAAA-MM`, `/calculate-statistics/{y}/{m}`, `/template` |
| Reconciliation | `/reconciliation` | `/generate/{y}/{m}`, `/{y}/{m}`, `PUT /{id}/justify`, `GET /{y}/{m}/report/pdf` (acta de hallazgos en PDF, auditada como `export`) |
| Enterprise | `/enterprise` | `POST /upload` (multipart: file, `confirm=false` = vista previa por mes, `replace`), `/imports` (historial, filtros año/mes/estado), `/imports/{id}`, `/imports/{id}/void` (admin, coord; motivo), `/areas`, `/cups` (+ `PUT /cups/{id}`: controles, sección, revisado, `main_product_id`; `POST /cups/review`), `/statistics/portafolio` y `/statistics/purchase-plan` (`period=AAAA-MM` destino, `section_id`, `format=json|xlsx`). Parser en `app/utils/enterprise_parser.py`, lógica en `enterprise_service.py` |
| Transfers | `/transfers` | Listado por estado, solicitar, `/{id}/confirm` (total o parcial), `/{id}/reject` |
| Physical counts | `/physical-counts` | Conteo físico mensual: abrir (`warehouse_id`, fecha), `GET /{id}`, `PUT /{id}/items` (cantidades y justificación), `/{id}/finish` (todo contado y diferencias justificadas), `POST /items/{id}/adjust` (admin, coord; motivo; crea el ajuste). Páginas `/inventario/conteos` y `/inventario/conteos/:id` |
| Mapa | `/mapa` | `/roles` (Capa A: roles, módulos y flujos declarados en `app/mapa/flujos.py`, permisos tomados de `deps.py`; flujos `activo` o `planeado`), `/actividad` (Capa B: agregado en SQL desde `audit_log` con `event_type`; `desde`/`hasta` ≤ 366 días, `seccion`, `tipo`, `agrupar=rol|persona`; pendientes = pedidos en aprobación, traslados pendientes, incidentes abiertos), `/pendientes`. Lógica en `mapa_service.py`. Página `/mapa` (React Flow `@xyflow/react` 13 + `@dagrejs/dagre`; pestañas Roles y flujos / Actividad, modo Quieto o En vivo cada 5 s) |
| Requests | `/requests` | Solicitudes de reactivos a la bodega: listado (`status`, el bacteriólogo solo ve las suyas), `/pending-count` (insignia del menú), `GET /{id}` (con lotes FEFO sugeridos si está pendiente y quien consulta entrega), crear, `/{id}/cancel`, `/{id}/deliver` (líneas por lote), `/{id}/reject` (motivo). Página `/bodega/solicitudes` (bacteriólogo: menú «Pedir a bodega» en Kardex) |
| Temperatures | `/temperatures` | Neveras: `/fridges` (bodegas con `temperature_controlled`), `/sheet?year&month` (planilla días × turno), `/today` (lecturas que faltan hoy), `POST /`, `PUT /{id}` (corrección, admin/coord, motivo). Página `/inventario/temperaturas` (imprimible) |
| Notices | `/notices` | Avisos: listado (`box=recibidos|enviados|todos`, `status`), `/open-count` (insignia: abiertos e importantes), crear (`por_agotarse`, `faltante`), `/{id}/attend` (respuesta), `/{id}/escalate` (la bodega pasa un «se acaba» a coordinación y estadística). Página `/avisos` |
| Invoices | `/invoices` | Facturas de la bodega: listado (`order_id`), subir (multipart: file, `order_id`, `invoice_number`, `notes`; crea aviso `factura`), `/{id}/download` (auditado como `export`). Página `/facturas` y tarjeta en el detalle del pedido |
| Equipment | `/equipment` | Listado por sección, crear, editar (con `procedure_ids`) |
| Bulk | `/bulk` | `/products` (sección opcional, avisa), `/procedures`, `/recipes`, `/lots` = stock inicial (lote con saldo, vencimiento, costo unitario, bodega; crea lote + entrada; vencidos entran como `vencido`; lote existente se omite) (multipart, `confirm=false` = vista previa), `/template/{tipo}` |
| Users / Settings | `/users`, `/settings` | Usuarios (admin): CRUD, `/{id}/reset-password`. Configuración (admin, coord): secciones, bodegas, unidades, `/parameters` |

Páginas de Enterprise (menú Producción): `/produccion/enterprise` (importar con arrastrar y soltar + pestaña historial con detalle y anulación), `/produccion/portafolio`, `/produccion/plan-compras` ("DRA PILAR"; «Generar pedido» lleva a `/pedidos/sugerido`), `/produccion/cups` (CUPS por revisar). Cliente en `services/enterpriseApi.ts`, tipos en `types/enterprise.ts`. `vite.config.ts` acepta `REHABLAB_API_TARGET` para apuntar el proxy a otra API.

Páginas de frontend con ruta propia (además del menú): `/procedimientos/:id/receta` (editor de receta en página completa; admin, coordinador; el modal `RecipeItemModal` queda como "Agregar rápido") y `/suppliers/:id/incidentes` (incidentes del proveedor con filtros y formulario en la página; admin, coordinador, compras; alias `/proveedores/:id/incidentes`). El tipo se elige del catálogo SKYLAB con `components/suppliers/SkylabTypeFields.tsx` (categoría → "PROV8000 — sub criterio"), también en el modal de incidente y en la recepción de pedidos ("¿El pedido presenta incidentes?" Sí/No, obligatoria). El Kardex muestra la cuadrícula 1–N aunque el mes no tenga registros.

Diseño visual (dic. 2026): paleta en `tailwind.config.js` y como variables CSS en `src/styles/index.css` (`brand` #1e3a5f sidebar/banner, `accent` #338dfc botones/activo, `canvas` #f0f2f5 fondo, `ink`/`muted`/`line`). La escala `slate` está remapeada a los grises del diseño (no usar grises nuevos). Componentes: `StatCard` (KPIs; `KPICard` lo envuelve), `StatusBadge` (Óptimo/Bajo/Crítico con la regla del stock útil), `AlertCard`, `QuickAccessCard`, `ActionMenu` (⋮), `SearchBar` (lleva a `?q=` de productos, lotes o procedimientos), `UserMenu`; `DataTable` con "Mostrando X a Y de Z", filas por página, `bare` e `initialSearch`. Sidebar 260/72 px: tableta siempre angosta, móvil como panel. Los contenedores de tablas con scroll deben ser `relative overflow-x-auto` (los `sr-only` desbordan la página si no).

Pulido con skills (dic. 2026): fuente IBM Plex Sans autoalojada (`@fontsource`, el lab no tiene internet); colores de gráficas en `src/lib/chartTheme.ts` (verde/ámbar/rojo reservados para estado); carga con `Skeleton`/`SkeletonRows`/`PageSkeleton` (no spinners); `ConfirmModal` en vez de `window.confirm`; `softenCaps()` (`src/lib/text.ts`) suaviza frases en MAYÚSCULAS del backend; encabezados en tipo oración (sin `uppercase`); `focus-visible` en controles, enlace "Saltar al contenido" y `prefers-reduced-motion`. El Dashboard abre con `AttentionStrip` ("Requiere atención hoy") y `ExpiryTimeline` (vencimientos a 90 días, punto ∝ valor); el login tiene panel de marca a la izquierda.

Extras: `/purchase-orders/{id}/mark-sent`, `/purchase-orders/generate-suggested` (desde la estadística), `/suppliers/{id}/incidents`, `/suppliers/{id}/purchase-history`; reportes `/reports/fpi/{y}/{m}` (incluye incidentes del mes con código SKYLAB, conteo por categoría y por código, y evaluación por proveedor con PROV0000 si no tuvo incidentes), `/cost-per-test`, `/profitability-by-contract`, `/consumption-by-section/{y}/{m}`, `/stock-valuation`, `/expiring-products`, `/audit-trail?q=` (en `lab_report_service.py`; `format=json` o `xlsx`).

### Roles (ENUM `user_role`)

`admin`, `coordinador`, `auxiliar`, `compras`, `gerencia`, `auditor`, `bacteriologo`, `estadistica` (009: Elizabeth; importa Enterprise, ve producción/estadística, calcula la estadística de pedido (`ROLES_CALCULAR_ESTADISTICA`), ve proveedores y crea/edita pedidos en BORRADOR sin aprobarlos; inicio en `/produccion/resumen`). Siempre en español.
Backend: constantes `ROLES_*` de `app/api/deps.py`. Frontend: `src/lib/permissions.ts` (menú, rutas con
`RequireRole` que redirige a la página de inicio del rol —`homePath`— con aviso, y botones). Deben coincidir.

Matriz vigente (mega-prompt, dic. 2026); lo que no aparece conserva sus permisos anteriores:

| Área | Roles |
|---|---|
| Dashboard (`ROLES_DASHBOARD`) | admin, coordinador, gerencia (los demás entran a: auxiliar → productos, compras → pedidos, auditor → auditoría, bacteriólogo → Kardex) |
| Productos y carga masiva | admin, coordinador |
| Movimientos, entradas, traslados, recibir pedidos (`ROLES_MOVIMIENTOS`) | admin, coordinador, auxiliar (compras ya no) |
| Kardex | admin, coordinador, bacteriólogo (solo el suyo); supervisión admin, coordinador |
| Ver inventario y todo lo demás | todos menos bacteriólogo (`sin_bacteriologo` en router.py para todos los routers salvo auth y kardex) |
| Crear pedidos / aprobar | admin, coordinador, compras, estadistica / admin, coordinador |
| Reportes gerenciales | admin, coordinador, gerencia, auditor |
| Importar producción, estadística, conciliación (`ROLES_PRODUCCION`) | admin, coordinador; ver además gerencia, auditor, compras, estadistica |
| Importar Enterprise (`ROLES_IMPORTAR_ENTERPRISE`) | admin, coordinador, estadistica |
| Cerrar períodos / reabrir | admin, coordinador / solo admin |
| Ver auditoría (`ROLES_VER_AUDITORIA`) | admin, auditor (`ALCANCE_POR_ROL` solo tiene estos dos) |
| Mapa del sistema (`ROLES_MAPA`) | admin, coordinador, gerencia, auditor, auxiliar. Por persona (`ROLES_MAPA_PERSONAS`) solo admin y auditor; gerencia y coordinadora ven agregado por rol sin nombres; el auxiliar solo flujos donde participa bodega; bacteriólogo, compras y estadística 403. Nunca datos de pacientes. Un flujo nuevo se declara en `flujos.py` (el test `test_mapa_flujos.py` valida roles, módulos y permisos) |
| Proveedores (editar) | admin, coordinador, compras |
| Equipos y configuración (`ROLES_CONFIGURACION`) | admin, coordinador |
| Usuarios | admin |

- Información financiera (márgenes, rentabilidad por EPS, costos indirectos/salarios): admin, coordinador, gerencia, auditor. A los demás el backend les anula esos campos.
- Reportes: compras solo ve los de abastecimiento (`ROLES_REPORTES_COMPRAS`: inventario, movimientos, vencimientos, sugerencia de pedidos, consumo de insumos, consumo por sección, valorización por proveedor). Log de auditoría y audit-trail: admin, auditor
- Contratos: el auxiliar no los ve (solo la lista para escoger EPS al registrar exámenes)
- Proveedores: ver admin, coordinador, compras, gerencia, auditor, estadistica; registrar incidentes además auxiliar; resolverlos admin, coordinador, compras
- Pedidos: ver además gerencia, auditor y auxiliar (para recibir); marcar enviado: quien crea pedidos
- Auditoría: categorías por `entity_type` en `audit_service.CATEGORIAS` (incluye kardex, produccion, configuracion)
- Editar costeo y contratos: admin, coordinador. Registrar exámenes: admin, coordinador, auxiliar.
- Historial de exámenes (`ROLES_HISTORIAL_EXAMENES`): admin, coordinador, gerencia, auditor ven todo; el auxiliar solo los que él registró (el endpoint fuerza `performed_by`) y sin tarifa ni margen.

## Fases de desarrollo

Las cuatro fases están implementadas, más el módulo de Compras (proveedores, pedidos con aprobación y recepción) y la auditoría completa (migración 005), y el flujo real del laboratorio (migración 006): bacteriólogo y Kardex personal, equipos, producción del Cubo, estadística y pedido sugerido, conciliación mensual, cierre de períodos, traslados, carga masiva, usuarios y configuración.

**Fase 1 (Semanas 1–3): Catálogo e Inventario**
Productos, lotes, entradas/salidas, kardex, alertas de vencimiento.

**Fase 2 (Semanas 4–6): Costeo**
Recetas de consumo por procedimiento CUPS, cálculo de costo directo + mano de obra + indirectos.

**Fase 3 (Semanas 7–8): Rentabilidad y Dashboard**
Contratos, tarifas pactadas vs costo real, margen por examen, dashboard gerencial.

**Fase 4 (Semanas 9–12): Alertas inteligentes y Reportes**
Alertas automáticas, sugerencia de pedidos, reportes exportables, trazabilidad para auditorías de habilitación.

## Reglas de negocio importantes

- Los lotes se descartan con FEFO: primero vence, primero sale
- El costeo tiene tres componentes: insumos directos + mano de obra + costos indirectos
- Rentabilidad = tarifa pactada del contrato − costo total del procedimiento
- Los registros INVIMA tienen fecha de vencimiento y el sistema debe alertar cuando están por vencer
- El laboratorio opera bajo estándares de habilitación del Ministerio de Salud (Resolución 3100 de 2019)
- Un lote vencido por fecha no se consume: `consume_product_fefo()` filtra `expiry_date >= CURRENT_DATE` y al iniciar la API los lotes y contratos vencidos pasan a estado `vencido`
- Al registrar un examen se descuentan los insumos obligatorios con FEFO y se GUARDA el costo real (lotes usados + mano de obra + indirectos) y la tarifa vigente; no se recalcula después
- Registro de exámenes (`costing_service.registrar_examenes`, núcleo único de `/procedure-logs` y `/costing/exams`): N exámenes = N filas en `procedure_logs`, cada una con su consumo en `procedure_consumption_detail` (si un lote se agota a mitad de tanda, los siguientes toman el próximo). Todo o nada si falta stock. `performed_at` puede ser pasado (no futuro); la tarifa es la vigente ESE día y el contrato debe estar vigente ese día. Al final refresca `mv_current_stock` y regenera las alertas de stock mínimo (en savepoint)
- Reportes gerenciales: ingreso = suma de tarifas cobradas; margen = ingreso − costo; semáforo EPS > 20 % verde, 10–20 % amarillo, < 10 % rojo; comparativo alerta si el margen cae > 5 puntos; cobertura = stock útil ÷ consumo diario (salidas del periodo), < 15 días se resalta
- Backups: `pg_dump` excluye las extensiones `uuid-ossp`/`pgcrypto` (son de `postgres`; vitalab no puede borrarlas al restaurar) y `restore_db` las crea con IF NOT EXISTS
- Asignación de indirectos: mano de obra = costo por minuto del personal × minutos del examen; demás = monto mensual ÷ exámenes estimados por mes. Se materializa en `procedure_overhead_allocation`
- Rentabilidad = tarifa cobrada − costo guardado, desde `procedure_logs` (datos reales, con fechas en hora de Bogotá)
- Período cerrado: `period_service.verificar_periodo_abierto(db, fecha, accion)` bloquea movimientos, entradas de lote, exámenes, recepciones, Kardex, traslados, importación de producción y conciliación con fecha de ese mes. Solo se cierran meses terminados; reabrir exige admin y motivo
- Importación Enterprise: lee todas las hojas con "Estadísticas por:"; el pie "Informe generado por" se repite en cada página (no es el final); CUPS completo (hay de 7 dígitos); una fila por CUPS y área (un CUPS puede estar en dos áreas); las hojas del mismo mes se SUMAN en una importación por mes (avisa si un CUPS+área se repite entre hojas o si el mes está incompleto); cada hoja debe ser de un solo mes. Addendum (archivo real de oct. 2026: 185 exámenes, 19 áreas, 47.731 pruebas): CUPS = `^\d{6,7}` completo (variantes 9013051/9013052 son distintas); se saltan "Página N de X", pie y encabezados repetidos; nombre y valores en la misma fila o en la siguiente; números como texto ("1.475.000"); cada "Total pruebas grupo" se coteja con la suma del área y si no cuadra la importación exige `accept_mismatch=true` (queda anotado); aviso si pruebas ≠ órdenes; la hoja plana se ignora (y se coteja) si el libro trae el informe original, y sola exige `period=AAAA-MM`; áreas nuevas se crean con el texto tal cual
- PORTAFOLIO por examen (`enterprise_service.portafolio`): mes destino, base = 5 meses anteriores, promedio de los últimos 3 con datos, +20 %, + controles del examen = consumo total (ceil). Plan de compras por examen: proyectadas = ceil(prom3 × 1,2); total = proyectadas + controles; pruebas por kit = rendimiento ÷ cantidad por prueba del reactivo principal; kits = ceil((total − pruebas en stock útil − pruebas ya pedidas) ÷ pruebas por kit); urgente si cobertura < 15 días. Si varios exámenes comparten reactivo, el total de compra se calcula una vez por reactivo («Por reactivo»). El pedido real sigue siendo por reactivo (estadística existente)
- Producción de un mes: si el período tiene importación del Cubo se usa esa; si no, `procedure_logs` ("registrada"). La importación excluye filas anuladas/canceladas/rechazadas y fechas fuera del mes; reemplazar exige `replace=true` (si no, 409)
- Estadística de pedido (estilo PORTAFOLIO): meses base = los 5 anteriores al mes destino; consumo = producción × receta (obligatoria); promedio de los últimos 3 con datos; total = promedio × 1,2 + `monthly_controls`; presentaciones = ceil(total ÷ rendimiento); a pedir = ceil((total − stock útil − pendiente en pedidos) ÷ rendimiento). Sin rendimiento o sin datos → `pendiente_validar`. El pedido sugerido crea un borrador por proveedor (`purchase_order_service.crear_borradores`)
- Conciliación: diferencia = salidas reales − esperado (producción × receta); tolerancia 5 %; fuera de tolerancia se justifica (desperdicio, calibración, control de calidad, repetición, error de registro, otro). Nunca ajusta inventario. Regenerar conserva las justificaciones. El "acta de hallazgos" es un PDF con reportlab (`reconciliation_pdf.py`): solo productos con diferencia ≠ 0, resumen (con diferencia, justificados, pendientes) y firmas; la vista de impresión del navegador queda como alternativa
- Conteo físico (Pilar: mensual, el último día del mes; 1 bodega y 3 neveras, Jair entrega por caja): la foto incluye lotes vencidos sin descartar; finalizar exige todo contado y cada diferencia justificada; el inventario NUNCA se corrige solo: admin o coordinador aplica cada ajuste (`ajuste_entrada`/`ajuste_salida`, referencia `CONTEO-{id}`). Roles: `ROLES_CONTEO_FISICO` (= movimientos; Elizabeth ayuda a contar físicamente pero no registra) y `ROLES_AJUSTAR_CONTEO` (admin, coordinador)
- Solicitudes a bodega (Jair: hoy los bacteriólogos sacan de las neveras sin avisar; él entrega por caja; no hay devoluciones): pide admin, coordinador o bacteriólogo (`ROLES_SOLICITAR_REACTIVOS`; el bacteriólogo solo productos de sus secciones); entrega o rechaza `ROLES_ENTREGAR_REACTIVOS` (= movimientos); ven además gerencia y auditor. Entregar valida todo antes de mover (lote del producto, disponible, sin vencer, con saldo; no más de lo pedido), verifica período abierto, crea una `salida` por lote (referencia `SOL-n`) y, si quien pidió es bacteriólogo, un INGRESO en su Kardex; audita con `event_type` solicitud/entrega/devolucion (alimenta el mapa). Riesgo abierto: si además se registran exámenes en RehabLab, su consumo FEFO y la entrega descontarían dos veces el mismo reactivo (preguntar a Pilar)
- Temperaturas: `ROLES_TEMPERATURAS` (= movimientos) registra, `ROLES_CORREGIR_TEMPERATURA` (admin, coordinador) corrige; todos menos bacteriólogo ven la planilla. No futuro; una por turno; la lectura se debe desde las 7 a. m. / 2 p. m. (hora de Bogotá) para contar como faltante
- Avisos (015): crea `por_agotarse` admin/coord/bacteriólogo (`ROLES_AVISAR_AGOTARSE`; el bacteriólogo solo productos de sus secciones), `faltante` = movimientos (`ROLES_AVISAR_FALTANTE`); ven `ROLES_VER_AVISOS` (admin, coord, auxiliar, bacteriólogo, estadistica, compras). Atiende el rol destino o admin. Un aviso no mueve inventario ni crea pedidos. No usan `event_type` (no se miden en la actividad del mapa)
- Facturas (015): sube `ROLES_SUBIR_FACTURAS` (= movimientos), ven `ROLES_VER_FACTURAS` (= ver pedidos). No se borran
- Recepción: cada línea puede ir a otra bodega/nevera (`warehouse_id` de la línea; si no, la de la recepción) y llevar `arrival_temperature`; fuera del rango de almacenamiento del producto queda anotado en las notas del lote (no bloquea: si llegó mal, es un incidente). El correo al proveedor por un incidente es un `mailto:` que se prepara en `/suppliers/:id/incidentes` (nada se envía solo)
- Semáforo (`/inventario/semaforo`): lotes con existencias por bodega/nevera agrupados por color (regla del sistema) y marcados «etiquetar» si cambiaron de color en el mes o llegaron en el mes; se imprime como hoja de conteo. Solo frontend (usa `/lots?include_expired=true`)
- Solicitudes: si el producto tiene rendimiento > 1, se pide por defecto en cajas (cantidad × rendimiento en la unidad del producto)
- Traslados: se solicitan y quien recibe confirma; al confirmar sale del lote origen y entra a un lote con el mismo número en la bodega destino (lo crea o lo suma)
- Kardex: el bacteriólogo solo registra productos de sus secciones; no futuro; la salida no puede dejar saldo negativo; anular un INGRESO se rechaza si algún día desde su fecha quedaría con saldo negativo (`_verificar_saldos_sin`); anular salidas no se valida; se compara con las salidas del sistema en `/kardex/reconciliation`
- Vencimiento del LOTE ≠ vencimiento del registro INVIMA. Lote por vencer = pérdida económica (se muestra con valor en pesos: cantidad × costo unitario); INVIMA por vencer = no se puede usar legalmente. Semáforo de lotes: verde > 90 días, amarillo 30–90, rojo < 30, rojo oscuro vencido. Constantes en `lot_service` (`DIAS_EN_RIESGO`, `DIAS_POR_VENCER`)
- Stock ÚTIL = lotes disponibles que no están vencidos ni vencen en < 30 días (`lot_service.existencias_por_producto`, calculado en vivo, no en `mv_current_stock`). Es el que se compara con el mínimo en la alerta de stock, el KPI del dashboard, el listado/detalle de productos y la sugerencia de pedidos
- Severidad de alertas: `info` = baja, `warning` = media, `high` = alta, `critical` = crítica. Se generan al iniciar la API y con `POST /alerts/generate`
- Auditoría: toda acción que cambia datos llama `audit_service.registrar_auditoria(db, user_id=, action=, entity_type=, entity_id=, old_values=, new_values=, description=)`. `action` es un verbo en inglés (create, update, approve, receive, report_incident…; etiquetas en español en `AUDIT_ACTIONS` del frontend) y `description` una frase en español con nombres y valores en COP; si se omite se genera una. Los incidentes se auditan con `entity_type="supplier"` para que salgan en el historial del proveedor. Las descargas de reportes se auditan con sus filtros
- Calificación del proveedor (últimos 12 meses): 5 − pesos de incidentes (baja 0,25, media 0,5, alta 1, crítica 2; resueltos cuentan la mitad), mínimo 1. Bueno ≥ 4, regular ≥ 2,5, malo
- Pedido sugerido (`purchase_order_service.generar_desde_sugerido`): productos con stock útil < mínimo; objetivo = máximo (o mínimo si no hay); resta lo pendiente en pedidos abiertos (no duplica si se corre dos veces); redondea a la presentación; proveedor por calificación, luego menor tiempo de entrega, luego precio; un borrador por proveedor
- Recepción de pedidos: un lote por línea (`lot_service.crear_lote`, con movimiento de entrada), actualiza el precio en `supplier_products`, estado parcial/recibido, refresca `mv_current_stock` y regenera alertas de stock. Número PO con `pg_advisory_xact_lock`
- Fechas y horas siempre en hora de Colombia (`app/utils/dates.py`); montos en COP sin decimales ($1.250.000)
- Secciones del lab: Química, Hematología, Microbiología, Inmunología, Uroanálisis, Parasitología, Coagulación, Hormonas, Marcadores Tumorales, Gases Arteriales

## Comandos para correr el proyecto

```bash
# Máquina del laboratorio (Windows): ver docs/INSTALACION.md
scripts\start_rehablab.bat     # API en 127.0.0.1:8000 + web en 0.0.0.0:5173
scripts\stop_rehablab.bat      # mata lo que escucha en 8000 y 5173
scripts\backup_db.bat          # backups/rehablab_backup_AAAA-MM-DD_HHMM.sql, conserva 30
scripts\restore_db.bat backups\rehablab_backup_....sql
scripts\reset_admin.bat        # restablece la contraseña de un admin (y lo reactiva), auditado

# Desarrollo con Docker
docker-compose up -d

# Backend manual
cd backend
pip install -r requirements.txt
uvicorn app.main:app --port 8000   # sin --reload en Windows

# Frontend manual
cd frontend
npm install
npm run dev

# Crear la base de datos manualmente (vitalab debe ser dueño de TODO, incluidos los ENUM)
psql -U postgres -c "CREATE USER vitalab WITH PASSWORD 'vitalab_dev';"
psql -U postgres -c "CREATE DATABASE vitalab_db OWNER vitalab;"
psql -U vitalab -d vitalab_db -f database/schema.sql

# Base creada antes de una migración: aplicar las que falten, en orden
psql -U vitalab -d vitalab_db -f database/migrations/001_fefo_excluir_vencidos.sql   # etc.
```

Si el esquema se cargó como `postgres`, los ENUM quedan a su nombre y las migraciones que
los modifican fallan con "debe ser dueño del tipo". Se corrige una vez, como `postgres`:

```sql
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT typname FROM pg_type WHERE typtype = 'e' AND typnamespace = 'public'::regnamespace LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO vitalab', t);
  END LOOP;
END $$;
```

## Relación con SKYLAB

RehabLab NO reemplaza SKYLAB. Lo complementa. SKYLAB maneja el inventario operativo (entradas, salidas, traslados, requisiciones). RehabLab agrega la capa de inteligencia: costeo, rentabilidad, alertas inteligentes y reportes gerenciales. El campo `skylab_code` en la tabla `products` permite referencia cruzada.
