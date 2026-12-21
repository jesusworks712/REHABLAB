"""Costeo por procedimiento: costos indirectos, asignación por examen y registro de exámenes.

Costo de un examen = insumos directos + mano de obra + costos indirectos.

Asignación automática de costos mensuales a cada examen (se guarda en
procedure_overhead_allocation, que es lo que usa calculate_procedure_cost()):
- Mano de obra: costo por minuto del personal (suma de salarios ÷ suma de
  minutos laborados al mes) × minutos estimados del examen.
- Demás indirectos: monto mensual ÷ exámenes estimados por mes (system_config).
"""

import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import case, delete, func, insert, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.alert import Alert
from app.models.contract import Contract, ContractProcedureRate
from app.models.costing import OverheadCost, ProcedureOverheadAllocation
from app.models.lot import Lot
from app.models.procedure import Procedure, ProcedureConsumptionDetail, ProcedureLog
from app.models.product import Product
from app.models.user import User
from app.schemas.common import Page
from app.schemas.costing import (
    ContractRateComparison,
    CostBreakdown,
    CostingSettings,
    ExamBatchResult,
    ExamConsumption,
    ExamCreate,
    ExamDetail,
    ExamLotUsage,
    ExamPreview,
    ExamPreviewItem,
    ExamRead,
    OverheadRead,
    OverheadWrite,
)
from app.services import alert_service, inventory_service, recipe_service
from app.services.audit_service import nombre_usuario, registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import LAB_TZ, ahora_utc, hoy_bogota, inicio_dia_sql

VOLUME_KEY = "monthly_exam_volume"
# procedure_logs.margin_percentage es NUMERIC(7,4): máximo ±999.9999
_MAX_PCT = 999.9999


# --- Configuración: volumen mensual de exámenes ---

async def obtener_volumen_mensual(db: AsyncSession) -> int | None:
    value = (await db.execute(text("SELECT value FROM system_config WHERE key = :k"), {"k": VOLUME_KEY})).scalar()
    try:
        return int(value) if value else None
    except ValueError:
        return None


async def actualizar_volumen_mensual(db: AsyncSession, volume: int, user_id: uuid.UUID | None) -> CostingSettings:
    old = await obtener_volumen_mensual(db)
    await db.execute(
        text(
            """
            INSERT INTO system_config (key, value, description, updated_by, updated_at)
            VALUES (:k, :v, 'Exámenes estimados por mes (reparto de costos indirectos)', :u, now())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
            """
        ),
        {"k": VOLUME_KEY, "v": str(volume), "u": user_id},
    )
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="update",
        entity_type="system_config",
        entity_id=VOLUME_KEY,
        old_values={"value": old},
        new_values={"value": volume},
    )
    await recalcular_asignaciones(db)
    return CostingSettings(monthly_exam_volume=volume)


# --- Costos indirectos ---

def _vigente():
    """Filtro: costos activos y vigentes hoy."""
    hoy = hoy_bogota()
    return (
        OverheadCost.is_active.is_(True),
        OverheadCost.effective_from <= hoy,
        or_(OverheadCost.effective_to.is_(None), OverheadCost.effective_to >= hoy),
    )


def _aplicar_datos(cost: OverheadCost, data: OverheadWrite) -> None:
    es_mano_obra = data.category == "mano_de_obra"
    cost.name = data.name
    cost.category = data.category
    cost.cost_type = "mano_de_obra" if es_mano_obra else "indirecto"
    cost.monthly_amount = data.monthly_amount
    cost.description = data.description
    cost.position = data.position if es_mano_obra else None
    cost.monthly_hours = data.monthly_hours if es_mano_obra else None
    cost.hourly_rate = round(data.monthly_amount / data.monthly_hours, 2) if es_mano_obra and data.monthly_hours else None
    cost.allocation_method = "por_tiempo" if es_mano_obra else "por_examen"
    cost.effective_from = data.effective_from or hoy_bogota()
    cost.effective_to = data.effective_to


async def listar_costos_indirectos(
    db: AsyncSession, page: int = 1, per_page: int = 50, include_inactive: bool = False
) -> Page[OverheadRead]:
    filters = [] if include_inactive else [OverheadCost.is_active.is_(True)]
    total = (await db.execute(select(func.count(OverheadCost.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            select(OverheadCost)
            .where(*filters)
            .order_by(OverheadCost.category, OverheadCost.name)
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).scalars().all()
    return Page[OverheadRead].build([OverheadRead.model_validate(r) for r in rows], total, page, per_page)


async def crear_costo_indirecto(db: AsyncSession, data: OverheadWrite, user_id: uuid.UUID | None) -> OverheadRead:
    cost = OverheadCost()
    _aplicar_datos(cost, data)
    db.add(cost)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="overhead_cost", entity_id=cost.id, new_values=data.model_dump()
    )
    await recalcular_asignaciones(db)
    return OverheadRead.model_validate(cost)


async def actualizar_costo_indirecto(
    db: AsyncSession, cost_id: int, data: OverheadWrite, user_id: uuid.UUID | None
) -> OverheadRead:
    cost = await db.get(OverheadCost, cost_id)
    if cost is None or not cost.is_active:
        raise NotFoundError("Costo indirecto no encontrado")
    old = OverheadRead.model_validate(cost).model_dump()
    _aplicar_datos(cost, data)
    await db.flush()
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="update",
        entity_type="overhead_cost",
        entity_id=cost_id,
        old_values=old,
        new_values=data.model_dump(),
    )
    await recalcular_asignaciones(db)
    return OverheadRead.model_validate(cost)


async def eliminar_costo_indirecto(db: AsyncSession, cost_id: int, user_id: uuid.UUID | None) -> None:
    """Desactiva el costo (los exámenes ya registrados conservan el costo calculado)."""
    cost = await db.get(OverheadCost, cost_id)
    if cost is None:
        raise NotFoundError("Costo indirecto no encontrado")
    if not cost.is_active:
        raise ConflictError("El costo indirecto ya estaba eliminado")
    cost.is_active = False
    await db.flush()
    await registrar_auditoria(
        db,
        user_id=user_id,
        action="delete",
        entity_type="overhead_cost",
        entity_id=cost_id,
        old_values={"is_active": True, "name": cost.name, "monthly_amount": float(cost.monthly_amount)},
        new_values={"is_active": False},
    )
    await recalcular_asignaciones(db)


# --- Asignación por examen ---

async def _tasas(db: AsyncSession) -> tuple[list[OverheadCost], float | None, int | None]:
    """Costos vigentes, costo por minuto de mano de obra y volumen mensual."""
    costos = list((await db.execute(select(OverheadCost).where(*_vigente()))).scalars().all())
    mano_obra = [c for c in costos if c.category == "mano_de_obra" and c.monthly_hours]
    minutos = sum(float(c.monthly_hours) * 60 for c in mano_obra)
    tasa_minuto = sum(float(c.monthly_amount) for c in mano_obra) / minutos if minutos else None
    return costos, tasa_minuto, await obtener_volumen_mensual(db)


async def recalcular_asignaciones(db: AsyncSession) -> int:
    """Recalcula el monto por examen de cada costo vigente para cada procedimiento activo."""
    costos, _, volumen = await _tasas(db)
    mano_obra = [c for c in costos if c.category == "mano_de_obra" and c.monthly_hours]
    minutos_mes = sum(float(c.monthly_hours) * 60 for c in mano_obra)
    indirectos = [c for c in costos if c.category != "mano_de_obra"]

    procedimientos = (
        await db.execute(select(Procedure.id, Procedure.estimated_minutes).where(Procedure.is_active.is_(True)))
    ).all()

    filas = []
    for proc_id, minutos in procedimientos:
        if minutos and minutos_mes:
            for c in mano_obra:
                filas.append(
                    {
                        "procedure_id": proc_id,
                        "overhead_cost_id": c.id,
                        # Cada salario aporta su parte del costo por minuto del personal
                        "allocated_amount_per_test": float(c.monthly_amount) / minutos_mes * minutos,
                        "notes": f"Automático: {minutos} min × costo por minuto del personal",
                    }
                )
        if volumen:
            for c in indirectos:
                filas.append(
                    {
                        "procedure_id": proc_id,
                        "overhead_cost_id": c.id,
                        "allocated_amount_per_test": float(c.monthly_amount) / volumen,
                        "notes": f"Automático: monto mensual ÷ {volumen} exámenes/mes",
                    }
                )

    await db.execute(delete(ProcedureOverheadAllocation))
    if filas:
        await db.execute(insert(ProcedureOverheadAllocation), filas)
    return len(filas)


async def _asignado(db: AsyncSession, procedure_ids: list[int]) -> dict[int, tuple[float, float]]:
    """(mano de obra, indirectos) por examen de cada procedimiento, desde las asignaciones."""
    es_mano_obra = OverheadCost.cost_type == "mano_de_obra"
    rows = (
        await db.execute(
            select(
                ProcedureOverheadAllocation.procedure_id,
                func.sum(case((es_mano_obra, ProcedureOverheadAllocation.allocated_amount_per_test), else_=0)),
                func.sum(case((es_mano_obra, 0), else_=ProcedureOverheadAllocation.allocated_amount_per_test)),
            )
            .join(OverheadCost, OverheadCost.id == ProcedureOverheadAllocation.overhead_cost_id)
            .where(ProcedureOverheadAllocation.procedure_id.in_(procedure_ids), OverheadCost.is_active.is_(True))
            .group_by(ProcedureOverheadAllocation.procedure_id)
        )
    ).all()
    return {pid: (float(lab or 0), float(ovh or 0)) for pid, lab, ovh in rows}


async def costos_totales(db: AsyncSession, procedure_ids: list[int]) -> tuple[dict[int, float], dict[int, int]]:
    """Costo total estimado e # de insumos de varios procedimientos (listados)."""
    directos, conteo = await recipe_service.costos_directos(db, procedure_ids)
    asignado = await _asignado(db, procedure_ids)
    totales = {
        pid: directos.get(pid, 0.0) + sum(asignado.get(pid, (0.0, 0.0))) for pid in procedure_ids
    }
    return totales, conteo


async def _tarifa_vigente(db: AsyncSession, contract_id: int, procedure_id: int, dia: date | None = None) -> float | None:
    """Tarifa pactada vigente el día `dia` (por defecto hoy)."""
    hoy = dia or hoy_bogota()
    rate = (
        await db.execute(
            select(ContractProcedureRate.agreed_rate)
            .where(
                ContractProcedureRate.contract_id == contract_id,
                ContractProcedureRate.procedure_id == procedure_id,
                ContractProcedureRate.effective_from <= hoy,
                or_(ContractProcedureRate.effective_to.is_(None), ContractProcedureRate.effective_to >= hoy),
            )
            .order_by(ContractProcedureRate.effective_from.desc())
            .limit(1)
        )
    ).scalar()
    return float(rate) if rate is not None else None


def _margen(rate: float, total: float) -> tuple[float, float]:
    margin = rate - total
    pct = margin / rate * 100 if rate else 0.0
    return margin, max(-_MAX_PCT, min(_MAX_PCT, pct))


async def calcular_costo_total_procedimiento(db: AsyncSession, procedure_id: int) -> CostBreakdown:
    """Desglose: insumos directos + mano de obra + indirectos, y comparación con tarifas."""
    procedure = await db.get(Procedure, procedure_id)
    if procedure is None:
        raise NotFoundError("Procedimiento no encontrado")

    receta = await recipe_service.obtener_receta(db, procedure_id)
    labor, overhead = (await _asignado(db, [procedure_id])).get(procedure_id, (0.0, 0.0))
    total = receta.direct_cost + labor + overhead
    costos, tasa_minuto, volumen = await _tasas(db)

    warnings: list[str] = []
    if not receta.items:
        warnings.append("El procedimiento no tiene receta de insumos: el costo directo es $0.")
    sin_precio = [i.product_name for i in receta.items if i.price_source == "sin_precio" and i.is_required]
    if sin_precio:
        warnings.append(f"Sin precio (nunca han tenido lotes): {', '.join(sin_precio)}.")
    if not any(c.category == "mano_de_obra" for c in costos):
        warnings.append("No hay costos de mano de obra registrados.")
    elif not procedure.estimated_minutes:
        warnings.append("El procedimiento no tiene tiempo estimado: no se le asigna mano de obra.")
    if any(c.category != "mano_de_obra" for c in costos) and not volumen:
        warnings.append("Falta configurar los exámenes estimados por mes: no se asignan costos indirectos.")

    # Tarifa vigente de cada contrato activo para este procedimiento
    hoy = hoy_bogota()
    tarifas = (
        await db.execute(
            select(Contract.id, Contract.entity_name, ContractProcedureRate.agreed_rate)
            .join(ContractProcedureRate, ContractProcedureRate.contract_id == Contract.id)
            .where(
                Contract.status == "activo",
                ContractProcedureRate.procedure_id == procedure_id,
                ContractProcedureRate.effective_from <= hoy,
                or_(ContractProcedureRate.effective_to.is_(None), ContractProcedureRate.effective_to >= hoy),
            )
            .distinct(Contract.id)
            .order_by(Contract.id, ContractProcedureRate.effective_from.desc())
        )
    ).all()
    rates = []
    for cid, entity, rate in tarifas:
        margin, pct = _margen(float(rate), total)
        rates.append(
            ContractRateComparison(
                contract_id=cid, entity_name=entity, agreed_rate=float(rate), margin=margin, margin_percentage=pct
            )
        )
    rates.sort(key=lambda r: r.margin_percentage)

    indirectos_mes = sum(float(c.monthly_amount) for c in costos if c.category != "mano_de_obra")
    return CostBreakdown(
        procedure_id=procedure_id,
        direct_cost=receta.direct_cost,
        labor_cost=labor,
        overhead_cost=overhead,
        total_cost=total,
        labor_rate_per_minute=tasa_minuto,
        overhead_per_exam=indirectos_mes / volumen if volumen else None,
        monthly_exam_volume=volumen,
        rates=rates,
        warnings=warnings,
    )


# --- Exámenes realizados ---

def _exam_query():
    return (
        select(ProcedureLog, Procedure.cups_code, Procedure.name, Contract.entity_name, User.full_name)
        .join(Procedure, Procedure.id == ProcedureLog.procedure_id)
        .outerjoin(Contract, Contract.id == ProcedureLog.contract_id)
        .outerjoin(User, User.id == ProcedureLog.performed_by)
    )


def _to_exam(log: ProcedureLog, cups: str, name: str, entity: str | None, user: str | None) -> ExamRead:
    f = lambda v: float(v) if v is not None else None  # noqa: E731
    return ExamRead(
        id=log.id,
        procedure_id=log.procedure_id,
        cups_code=cups,
        procedure_name=name,
        contract_id=log.contract_id,
        entity_name=entity,
        patient_identifier=log.patient_identifier,
        performed_at=log.performed_at,
        performed_by=user,
        direct_material_cost=f(log.direct_material_cost) or 0.0,
        labor_cost=f(log.labor_cost) or 0.0,
        overhead_cost=f(log.overhead_cost) or 0.0,
        total_cost=f(log.total_cost) or 0.0,
        agreed_rate=f(log.agreed_rate),
        margin=f(log.margin),
        margin_percentage=f(log.margin_percentage),
        notes=log.notes,
    )


async def listar_examenes(
    db: AsyncSession,
    procedure_id: int | None = None,
    page: int = 1,
    per_page: int = 25,
    contract_id: int | None = None,
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    performed_by: uuid.UUID | None = None,
) -> Page[ExamRead]:
    if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
        raise BusinessRuleError("La fecha final no puede ser anterior a la inicial")
    filters = []
    if performed_by:
        filters.append(ProcedureLog.performed_by == performed_by)
    if procedure_id:
        filters.append(ProcedureLog.procedure_id == procedure_id)
    if contract_id:
        filters.append(ProcedureLog.contract_id == contract_id)
    if fecha_inicio:
        filters.append(ProcedureLog.performed_at >= inicio_dia_sql(fecha_inicio))
    if fecha_fin:
        filters.append(ProcedureLog.performed_at < inicio_dia_sql(fecha_fin + timedelta(days=1)))
    total = (await db.execute(select(func.count(ProcedureLog.id)).where(*filters))).scalar_one()
    rows = (
        await db.execute(
            _exam_query()
            .where(*filters)
            .order_by(ProcedureLog.performed_at.desc(), ProcedureLog.id.desc())
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).all()
    return Page[ExamRead].build([_to_exam(*r) for r in rows], total, page, per_page)


async def obtener_examen(db: AsyncSession, exam_id: int) -> ExamDetail:
    row = (
        await db.execute(_exam_query().where(ProcedureLog.id == exam_id).execution_options(populate_existing=True))
    ).first()
    if row is None:
        raise NotFoundError("Examen no encontrado")
    consumo = (
        await db.execute(
            select(ProcedureConsumptionDetail, Product.name, Lot.lot_number)
            .join(Product, Product.id == ProcedureConsumptionDetail.product_id)
            .join(Lot, Lot.id == ProcedureConsumptionDetail.lot_id)
            .where(ProcedureConsumptionDetail.procedure_log_id == exam_id)
            .order_by(Product.name, ProcedureConsumptionDetail.id)
        )
    ).all()
    detalle = [
        ExamConsumption(
            product_id=d.product_id,
            product_name=pname,
            lot_id=d.lot_id,
            lot_number=lot_number,
            quantity_consumed=float(d.quantity_consumed),
            unit_cost=float(d.unit_cost),
            total_cost=float(d.total_cost),
        )
        for d, pname, lot_number in consumo
    ]
    return ExamDetail(**_to_exam(*row).model_dump(), consumption=detalle)


# Registro de varios exámenes a la vez ("hoy se hicieron 15 hemogramas para Emssanar")
MAX_EXAMENES_POR_REGISTRO = 200
# Margen para relojes desfasados al validar que la fecha de realización no sea futura
_TOLERANCIA_FUTURO = timedelta(minutes=5)


def _texto_faltante(i: ExamPreviewItem) -> str:
    u = f" {i.unit_abbreviation}" if i.unit_abbreviation else ""
    return f"No hay suficiente {i.product_name}. Disponible: {i.available_stock:g}{u}, necesario: {i.quantity_needed:g}{u}"


async def vista_previa_examen(
    db: AsyncSession,
    procedure_id: int,
    contract_id: int | None,
    cantidad: int = 1,
    performed_at: datetime | None = None,
) -> ExamPreview:
    """Lo que pasará al registrar: insumos a descontar, faltantes, costo estimado, tarifa y margen.

    El costo estimado usa el precio promedio de los lotes; el costo REAL se conoce al
    registrar, según los lotes que FEFO descuente.
    """
    procedure = await db.get(Procedure, procedure_id)
    if procedure is None or not procedure.is_active:
        raise NotFoundError("Procedimiento no encontrado o inactivo")
    if not 1 <= cantidad <= MAX_EXAMENES_POR_REGISTRO:
        raise BusinessRuleError(f"La cantidad debe estar entre 1 y {MAX_EXAMENES_POR_REGISTRO}")

    momento = performed_at or ahora_utc()
    if momento > ahora_utc() + _TOLERANCIA_FUTURO:
        raise BusinessRuleError("La fecha de realización no puede ser futura")
    dia = momento.astimezone(LAB_TZ).date()

    warnings: list[str] = []
    entity, rate = None, None
    if contract_id is not None:
        contract = await db.get(Contract, contract_id)
        if contract is None:
            raise NotFoundError("Contrato no encontrado")
        entity = contract.entity_name
        if contract.status != "activo":
            raise BusinessRuleError(f"El contrato con {entity} no está activo")
        if dia < contract.start_date or (contract.end_date and dia > contract.end_date):
            raise BusinessRuleError(f"El contrato con {entity} no estaba vigente el {dia:%d/%m/%Y}")
        rate = await _tarifa_vigente(db, contract_id, procedure_id, dia)
        if rate is None:
            warnings.append(
                f"El contrato con {entity} no tiene tarifa vigente para {procedure.cups_code}: "
                "el examen quedará registrado sin ingreso."
            )

    receta = await recipe_service.obtener_receta(db, procedure_id)
    items = [
        ExamPreviewItem(
            product_id=i.product_id,
            product_name=i.product_name,
            unit_abbreviation=i.unit_abbreviation,
            quantity_per_test=i.quantity_per_test,
            quantity_needed=i.quantity_per_test * cantidad,
            available_stock=i.available_stock,
            unit_cost=i.unit_cost,
            # Tolerancia por redondeo de decimales
            sufficient=i.available_stock + 1e-9 >= i.quantity_per_test * cantidad,
        )
        for i in receta.items
        if i.is_required
    ]
    if not items:
        warnings.append("El procedimiento no tiene insumos obligatorios en su receta. Configúrala antes de registrar exámenes.")

    labor, overhead = (await _asignado(db, [procedure_id])).get(procedure_id, (0.0, 0.0))
    por_examen = receta.direct_cost + labor + overhead
    total = por_examen * cantidad
    total_rate = rate * cantidad if rate is not None else None
    margin, pct = _margen(total_rate, total) if total_rate is not None else (None, None)
    return ExamPreview(
        procedure_id=procedure_id,
        cups_code=procedure.cups_code,
        procedure_name=procedure.name,
        contract_id=contract_id,
        entity_name=entity,
        quantity=cantidad,
        items=items,
        estimated_cost_per_exam=por_examen,
        estimated_total_cost=total,
        agreed_rate=rate,
        total_rate=total_rate,
        estimated_margin=margin,
        estimated_margin_percentage=pct,
        can_register=bool(items) and all(i.sufficient for i in items),
        warnings=warnings,
    )


async def registrar_examenes(
    db: AsyncSession,
    procedure_id: int,
    contract_id: int | None,
    cantidad: int,
    performed_at: datetime | None,
    patient_identifier: str | None,
    notes: str | None,
    user_id: uuid.UUID | None,
) -> ExamBatchResult:
    """Registra `cantidad` exámenes, cada uno con su propio consumo y costo.

    - Descuenta los insumos obligatorios con FEFO (consume_product_fefo); si a mitad de
      la tanda se acaba un lote, los exámenes siguientes toman el próximo y queda
      registrado en procedure_consumption_detail.
    - Costo directo = costo REAL de los lotes descontados (no el promedio); mano de obra e
      indirectos son los asignados por examen en ese momento. No se recalcula después.
    - Todo o nada: si falta stock para la tanda completa no se registra ninguno.
    - Al final refresca mv_current_stock y actualiza las alertas de stock mínimo.
    """
    previa = await vista_previa_examen(db, procedure_id, contract_id, cantidad, performed_at)
    if not previa.items:
        raise BusinessRuleError(previa.warnings[-1])

    procedure = await db.get(Procedure, procedure_id)
    momento = performed_at or ahora_utc()
    from app.services.period_service import verificar_periodo_abierto
    from app.utils.dates import LAB_TZ
    from app.models.product import LabSection
    await verificar_periodo_abierto(db, momento.astimezone(LAB_TZ).date(), "registrar exámenes")
    rate = previa.agreed_rate
    labor, overhead = (await _asignado(db, [procedure_id])).get(procedure_id, (0.0, 0.0))
    paciente = (patient_identifier or "").strip() or None
    actor = await nombre_usuario(db, user_id)
    contrato = await db.get(Contract, contract_id) if contract_id else None
    pagador = contrato.entity_name if contrato else "paciente particular"

    # Modo solicitudes: el inventario se gestiona vía bodega; no se descuenta FEFO aquí
    seccion = await db.get(LabSection, procedure.section_id) if procedure.section_id else None
    modo_solicitudes = seccion is not None and seccion.inventory_mode == "solicitudes"

    if not modo_solicitudes:
        faltantes = [_texto_faltante(i) for i in previa.items if not i.sufficient]
        if faltantes:
            raise BusinessRuleError("Stock insuficiente. " + ". ".join(faltantes) + ".")

    ids: list[int] = []
    for n in range(1, cantidad + 1):
        log = ProcedureLog(
            procedure_id=procedure_id,
            contract_id=contract_id,
            patient_identifier=paciente,
            section_id=procedure.section_id,
            performed_at=momento,
            performed_by=user_id,
            notes=notes,
        )
        db.add(log)
        await db.flush()

        directo = 0.0
        lotes_usados: dict[int, list[dict]] = defaultdict(list)
        for insumo in previa.items:
            if modo_solicitudes:
                # Costo estimado con costo promedio del catálogo; no se toca el inventario
                directo += (insumo.unit_cost or 0.0) * insumo.quantity_per_test
                continue
            consumos = await inventory_service.consumir_fefo(
                db, insumo.product_id, insumo.quantity_per_test, user_id, procedure_log_id=log.id
            )
            for c in consumos:
                costo = c.quantity * c.unit_cost
                directo += costo
                lotes_usados[insumo.product_id].append({"lot_id": c.lot_id, "quantity": c.quantity})
                db.add(
                    ProcedureConsumptionDetail(
                        procedure_log_id=log.id,
                        product_id=insumo.product_id,
                        lot_id=c.lot_id,
                        quantity_consumed=c.quantity,
                        unit_cost=c.unit_cost,
                        total_cost=costo,
                    )
                )

        total = directo + labor + overhead
        log.direct_material_cost = directo
        log.labor_cost = labor
        log.overhead_cost = overhead
        log.total_cost = total
        log.agreed_rate = rate
        if rate is not None:
            log.margin, log.margin_percentage = _margen(rate, total)
        await db.flush()

        valores = {"procedure_id": procedure_id, "contract_id": contract_id, "total_cost": total, "lotes": dict(lotes_usados)}
        if cantidad > 1:
            valores["registro"] = f"{n} de {cantidad}"
        if modo_solicitudes:
            valores["inventory_mode"] = "solicitudes"
        tanda = f" ({n} de {cantidad} de la tanda)" if cantidad > 1 else ""
        n_lotes = sum(len(v) for v in lotes_usados.values())
        if modo_solicitudes:
            consumo_desc = f"Costo estimado (modo solicitudes): {alert_service._cop(total)}. Sin descuento de inventario."
        else:
            consumo_desc = (f"Costo real: {alert_service._cop(total)}. Consumo: {len(previa.items)} insumos de "
                            f"{n_lotes} {'lote' if n_lotes == 1 else 'lotes'} (FEFO).")
        await registrar_auditoria(
            db, user_id=user_id, action="create", entity_type="procedure_log", entity_id=log.id, new_values=valores,
            description=f"{actor} registró el examen {procedure.name} #{log.id}{tanda} para {pagador}. {consumo_desc}",
        )
        ids.append(log.id)

    await inventory_service.refrescar_stock(db)
    alertas = await _alertas_stock_tras_consumo(db, [i.product_id for i in previa.items])
    return await _resultado_registro(db, ids, alertas)


async def _alertas_stock_tras_consumo(db: AsyncSession, product_ids: list[int]) -> list[str]:
    """Actualiza las alertas de stock mínimo y devuelve las abiertas de los insumos usados.

    Si la generación falla, el registro de exámenes no se pierde (savepoint).
    """
    try:
        async with db.begin_nested():
            await alert_service.generar_alertas_stock_minimo(db)
    except Exception:  # noqa: BLE001 — la alerta se regenera al iniciar la API o con POST /alerts/generate
        return []
    rows = await db.execute(
        select(Alert.title)
        .where(Alert.alert_type == "stock_minimo", Alert.status == "activa", Alert.product_id.in_(product_ids))
        .order_by(Alert.title)
    )
    return list(rows.scalars())


async def _resultado_registro(db: AsyncSession, ids: list[int], alertas: list[str]) -> ExamBatchResult:
    rows = (
        await db.execute(
            _exam_query().where(ProcedureLog.id.in_(ids)).order_by(ProcedureLog.id).execution_options(populate_existing=True)
        )
    ).all()
    exams = [_to_exam(*r) for r in rows]
    # Consumo total por lote: muestra cuándo la tanda pasó de un lote al siguiente
    consumo = (
        await db.execute(
            select(
                ProcedureConsumptionDetail.product_id,
                Product.name,
                ProcedureConsumptionDetail.lot_id,
                Lot.lot_number,
                func.sum(ProcedureConsumptionDetail.quantity_consumed),
                func.sum(ProcedureConsumptionDetail.total_cost),
                func.count(func.distinct(ProcedureConsumptionDetail.procedure_log_id)),
            )
            .join(Product, Product.id == ProcedureConsumptionDetail.product_id)
            .join(Lot, Lot.id == ProcedureConsumptionDetail.lot_id)
            .where(ProcedureConsumptionDetail.procedure_log_id.in_(ids))
            .group_by(ProcedureConsumptionDetail.product_id, Product.name, ProcedureConsumptionDetail.lot_id, Lot.lot_number, Lot.expiry_date)
            .order_by(Product.name, Lot.expiry_date)
        )
    ).all()
    detalle = [
        ExamLotUsage(
            product_id=pid, product_name=pname, lot_id=lid, lot_number=lot, quantity_consumed=float(q),
            unit_cost=float(c) / float(q) if q else 0.0, total_cost=float(c), exams=n,
        )
        for pid, pname, lid, lot, q, c, n in consumo
    ]
    con_tarifa = [e for e in exams if e.agreed_rate is not None]
    total_rate = sum(e.agreed_rate for e in con_tarifa) if con_tarifa else None
    total_margin = sum(e.margin or 0 for e in con_tarifa) if con_tarifa else None
    return ExamBatchResult(
        count=len(exams),
        exams=exams,
        direct_material_cost=sum(e.direct_material_cost for e in exams),
        total_cost=sum(e.total_cost for e in exams),
        total_rate=total_rate,
        total_margin=total_margin,
        margin_percentage=(total_margin / total_rate * 100) if total_rate else None,
        consumption=detalle,
        stock_alerts=alertas,
    )


async def registrar_examen_realizado(db: AsyncSession, data: ExamCreate, user_id: uuid.UUID | None) -> ExamDetail:
    """Un examen, ahora mismo (endpoint antiguo POST /costing/exams)."""
    result = await registrar_examenes(
        db, data.procedure_id, data.contract_id, 1, None, data.patient_identifier, data.notes, user_id
    )
    return await obtener_examen(db, result.exams[0].id)


async def registrado_por(db: AsyncSession, exam_id: int, user_id: uuid.UUID) -> bool:
    """¿Este examen lo registró este usuario? (el auxiliar solo ve los suyos)."""
    owner = (await db.execute(select(ProcedureLog.performed_by).where(ProcedureLog.id == exam_id))).scalar()
    return owner == user_id
