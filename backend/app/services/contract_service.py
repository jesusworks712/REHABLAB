"""Contratos con EPS/aseguradoras y sus tarifas pactadas por procedimiento."""

import uuid

from sqlalchemy import case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.contract import Contract, ContractProcedureRate
from app.models.procedure import Procedure, ProcedureLog
from app.schemas.common import Page
from app.schemas.contract import (
    ContractDetail,
    ContractListItem,
    ContractRead,
    ContractWrite,
    RateCreate,
    RateRead,
    RateUpdate,
)
from app.services import costing_service
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.utils.dates import hoy_bogota


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def marcar_contratos_vencidos(db: AsyncSession) -> list[int]:
    """Pasa a 'vencido' los contratos activos cuya fecha de fin ya pasó."""
    result = await db.execute(
        update(Contract)
        .where(Contract.status == "activo", Contract.end_date < hoy_bogota())
        .values(status="vencido")
        .returning(Contract.id)
    )
    ids = list(result.scalars().all())
    if ids:
        await registrar_auditoria(
            db, user_id=None, action="expire", entity_type="contract", entity_id=None,
            new_values={"status": "vencido", "contract_ids": ids},
        )
    return ids


def _estado_por_fecha(data: ContractWrite) -> str:
    """Un contrato 'activo' con fecha de fin pasada se guarda como vencido."""
    if data.status == "activo" and data.end_date and data.end_date < hoy_bogota():
        return "vencido"
    return data.status


async def _get_or_404(db: AsyncSession, contract_id: int) -> Contract:
    contract = await db.get(Contract, contract_id, populate_existing=True)
    if contract is None:
        raise NotFoundError("Contrato no encontrado")
    return contract


def _tarifa_vigente():
    hoy = hoy_bogota()
    return (
        ContractProcedureRate.effective_from <= hoy,
        or_(ContractProcedureRate.effective_to.is_(None), ContractProcedureRate.effective_to >= hoy),
    )


async def listar_contratos(
    db: AsyncSession, search: str | None = None, status: str | None = None, page: int = 1, per_page: int = 25
) -> Page[ContractListItem]:
    await marcar_contratos_vencidos(db)
    filters = []
    if status:
        filters.append(Contract.status == status)
    if search and search.strip():
        pattern = f"%{_escape_like(search.strip())}%"
        filters.append(
            or_(
                Contract.entity_name.ilike(pattern, escape="\\"),
                Contract.entity_nit.ilike(pattern, escape="\\"),
                Contract.contract_number.ilike(pattern, escape="\\"),
            )
        )

    total = (await db.execute(select(func.count(Contract.id)).where(*filters))).scalar_one()
    contracts = (
        await db.execute(
            select(Contract)
            .where(*filters)
            # Activos primero, luego por nombre
            .order_by(case((Contract.status == "activo", 0), else_=1), Contract.entity_name)
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).scalars().all()
    ids = [c.id for c in contracts]

    rates = dict(
        (
            await db.execute(
                select(ContractProcedureRate.contract_id, func.count(ContractProcedureRate.id))
                .where(ContractProcedureRate.contract_id.in_(ids), *_tarifa_vigente())
                .group_by(ContractProcedureRate.contract_id)
            )
        ).all()
    )
    con_tarifa = ProcedureLog.agreed_rate.is_not(None)
    stats = {
        cid: (n, ingreso, margen)
        for cid, n, ingreso, margen in (
            await db.execute(
                select(
                    ProcedureLog.contract_id,
                    func.count(ProcedureLog.id),
                    func.sum(case((con_tarifa, ProcedureLog.agreed_rate), else_=0)),
                    func.sum(case((con_tarifa, ProcedureLog.margin), else_=0)),
                )
                .where(ProcedureLog.contract_id.in_(ids))
                .group_by(ProcedureLog.contract_id)
            )
        ).all()
    }

    items = []
    for c in contracts:
        n, ingreso, margen = stats.get(c.id, (0, None, None))
        items.append(
            ContractListItem(
                **ContractRead.model_validate(c).model_dump(),
                rates_count=rates.get(c.id, 0),
                exams_count=n,
                margin_percentage=float(margen) / float(ingreso) * 100 if ingreso else None,
            )
        )
    return Page[ContractListItem].build(items, total, page, per_page)


async def _rates(db: AsyncSession, contract_id: int) -> list[RateRead]:
    rows = (
        await db.execute(
            select(ContractProcedureRate, Procedure.cups_code, Procedure.name)
            .join(Procedure, Procedure.id == ContractProcedureRate.procedure_id)
            .where(ContractProcedureRate.contract_id == contract_id, *_tarifa_vigente())
            .order_by(Procedure.cups_code)
        )
    ).all()
    costos, _ = await costing_service.costos_totales(db, [r.procedure_id for r, *_ in rows])
    result = []
    for rate, cups, name in rows:
        tarifa = float(rate.agreed_rate)
        costo = costos.get(rate.procedure_id, 0.0)
        margen = tarifa - costo
        result.append(
            RateRead(
                id=rate.id,
                contract_id=rate.contract_id,
                procedure_id=rate.procedure_id,
                cups_code=cups,
                procedure_name=name,
                agreed_rate=tarifa,
                effective_from=rate.effective_from,
                effective_to=rate.effective_to,
                notes=rate.notes,
                current_cost=costo,
                margin=margen,
                margin_percentage=margen / tarifa * 100 if tarifa else 0.0,
            )
        )
    return result


async def obtener_contrato(db: AsyncSession, contract_id: int) -> ContractDetail:
    """Contrato con sus tarifas vigentes, comparadas con el costo estimado actual."""
    contract = await _get_or_404(db, contract_id)
    return ContractDetail(**ContractRead.model_validate(contract).model_dump(), rates=await _rates(db, contract_id))


async def crear_contrato(db: AsyncSession, data: ContractWrite, user_id: uuid.UUID | None) -> ContractRead:
    values = data.model_dump()
    values["status"] = _estado_por_fecha(data)
    contract = Contract(**values)
    db.add(contract)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="contract", entity_id=contract.id, new_values=values
    )
    return ContractRead.model_validate(await _get_or_404(db, contract.id))


async def actualizar_contrato(
    db: AsyncSession, contract_id: int, data: ContractWrite, user_id: uuid.UUID | None
) -> ContractRead:
    contract = await _get_or_404(db, contract_id)
    new_values = data.model_dump()
    new_values["status"] = _estado_por_fecha(data)
    old_values = {k: getattr(contract, k) for k in new_values}
    for key, value in new_values.items():
        setattr(contract, key, value)
    await db.flush()
    changed = {k for k in new_values if old_values[k] != new_values[k]}
    if changed:
        await registrar_auditoria(
            db,
            user_id=user_id,
            action="update",
            entity_type="contract",
            entity_id=contract_id,
            old_values={k: old_values[k] for k in changed},
            new_values={k: new_values[k] for k in changed},
        )
    return ContractRead.model_validate(await _get_or_404(db, contract_id))


async def _rate_read(db: AsyncSession, rate: ContractProcedureRate) -> RateRead:
    # Solo se crean tarifas vigentes; una tarifa histórica (effective_to pasado) no se edita
    found = next((r for r in await _rates(db, rate.contract_id) if r.id == rate.id), None)
    if found is None:
        raise BusinessRuleError("Esa tarifa ya no está vigente; agrega una nueva")
    return found


async def agregar_tarifa(
    db: AsyncSession, contract_id: int, data: RateCreate, user_id: uuid.UUID | None
) -> RateRead:
    contract = await _get_or_404(db, contract_id)
    if contract.status in ("vencido", "terminado"):
        raise BusinessRuleError(f"El contrato está {contract.status}; no admite tarifas nuevas")
    procedure = await db.get(Procedure, data.procedure_id)
    if procedure is None or not procedure.is_active:
        raise BusinessRuleError("El procedimiento no existe o está inactivo")
    if data.effective_from and data.effective_from > hoy_bogota():
        raise BusinessRuleError("La vigencia de la tarifa no puede empezar en el futuro")

    existente = await db.execute(
        select(ContractProcedureRate.id).where(
            ContractProcedureRate.contract_id == contract_id,
            ContractProcedureRate.procedure_id == data.procedure_id,
            *_tarifa_vigente(),
        )
    )
    if existente.first():
        raise ConflictError(f"{procedure.cups_code} ya tiene tarifa en este contrato. Edítala en lugar de agregar otra.")

    rate = ContractProcedureRate(
        contract_id=contract_id,
        procedure_id=data.procedure_id,
        agreed_rate=data.agreed_rate,
        effective_from=data.effective_from or hoy_bogota(),
        notes=data.notes,
    )
    db.add(rate)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="contract_rate", entity_id=rate.id,
        new_values={"contract_id": contract_id, **data.model_dump()},
    )
    return await _rate_read(db, rate)


async def actualizar_tarifa(db: AsyncSession, rate_id: int, data: RateUpdate, user_id: uuid.UUID | None) -> RateRead:
    """Cambia el valor pactado. Los exámenes ya registrados conservan la tarifa que se cobró."""
    rate = await db.get(ContractProcedureRate, rate_id)
    if rate is None:
        raise NotFoundError("Tarifa no encontrada")
    old = {"agreed_rate": float(rate.agreed_rate), "notes": rate.notes}
    rate.agreed_rate = data.agreed_rate
    rate.notes = data.notes
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="update", entity_type="contract_rate", entity_id=rate_id,
        old_values=old, new_values=data.model_dump(),
    )
    return await _rate_read(db, rate)


async def eliminar_tarifa(db: AsyncSession, rate_id: int, user_id: uuid.UUID | None) -> None:
    rate = await db.get(ContractProcedureRate, rate_id)
    if rate is None:
        raise NotFoundError("Tarifa no encontrada")
    await registrar_auditoria(
        db, user_id=user_id, action="delete", entity_type="contract_rate", entity_id=rate_id,
        old_values={"contract_id": rate.contract_id, "procedure_id": rate.procedure_id, "agreed_rate": float(rate.agreed_rate)},
    )
    await db.delete(rate)
    await db.flush()
