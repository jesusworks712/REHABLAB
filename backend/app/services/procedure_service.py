"""Procedimientos / exámenes identificados por código CUPS."""

import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.procedure import Procedure, ProcedureRecipe
from app.models.product import LabSection
from app.schemas.common import Page
from app.schemas.costing import ProcedureDetail, ProcedureListItem, ProcedureRead, ProcedureWrite
from app.services import costing_service, recipe_service
from app.services.audit_service import registrar_auditoria
from app.services.exceptions import BusinessRuleError, ConflictError, NotFoundError


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _get_or_404(db: AsyncSession, procedure_id: int) -> Procedure:
    result = await db.execute(
        select(Procedure)
        .where(Procedure.id == procedure_id)
        .options(selectinload(Procedure.section))
        .execution_options(populate_existing=True)
    )
    procedure = result.scalar_one_or_none()
    if procedure is None:
        raise NotFoundError("Procedimiento no encontrado")
    return procedure


async def _validar(db: AsyncSession, data: ProcedureWrite, exclude_id: int | None = None) -> None:
    if await db.get(LabSection, data.section_id) is None:
        raise BusinessRuleError("La sección seleccionada no existe")
    query = select(Procedure.id).where(func.upper(Procedure.cups_code) == data.cups_code)
    if exclude_id is not None:
        query = query.where(Procedure.id != exclude_id)
    if (await db.execute(query)).first():
        raise ConflictError(f"Ya existe un procedimiento con el código CUPS {data.cups_code}")


async def listar_procedimientos(
    db: AsyncSession,
    search: str | None = None,
    page: int = 1,
    per_page: int = 25,
    section_id: int | None = None,
    include_inactive: bool = False,
) -> Page[ProcedureListItem]:
    """Busca por código CUPS o nombre. Incluye costo estimado y # de insumos."""
    filters = [] if include_inactive else [Procedure.is_active.is_(True)]
    if section_id:
        filters.append(Procedure.section_id == section_id)
    if search and search.strip():
        pattern = f"%{_escape_like(search.strip())}%"
        filters.append(or_(Procedure.cups_code.ilike(pattern, escape="\\"), Procedure.name.ilike(pattern, escape="\\")))

    total = (await db.execute(select(func.count(Procedure.id)).where(*filters))).scalar_one()
    procedures = (
        await db.execute(
            select(Procedure)
            .where(*filters)
            .options(selectinload(Procedure.section))
            .order_by(Procedure.cups_code)
            .offset((page - 1) * per_page)
            .limit(per_page)
        )
    ).scalars().all()

    ids = [p.id for p in procedures]
    costos, conteo = await costing_service.costos_totales(db, ids)
    items = [
        ProcedureListItem(
            **ProcedureRead.model_validate(p).model_dump(),
            recipe_items=conteo.get(p.id, 0),
            estimated_cost=costos.get(p.id, 0.0),
        )
        for p in procedures
    ]
    sin_receta = (await db.execute(
        select(func.count(Procedure.id)).where(
            Procedure.is_active.is_(True),
            ~Procedure.id.in_(select(RecipeItem.procedure_id).distinct()),
        )
    )).scalar_one()
    result = Page[ProcedureListItem].build(items, total, page, per_page)
    return {**result.model_dump(), "total_without_recipe": sin_receta}


async def obtener_procedimiento(db: AsyncSession, procedure_id: int) -> ProcedureDetail:
    """Procedimiento con su receta de consumo completa y costo directo."""
    procedure = await _get_or_404(db, procedure_id)
    receta = await recipe_service.obtener_receta(db, procedure_id)
    return ProcedureDetail(**ProcedureRead.model_validate(procedure).model_dump(), recipe=receta)


async def crear_procedimiento(db: AsyncSession, data: ProcedureWrite, user_id: uuid.UUID | None) -> ProcedureRead:
    await _validar(db, data)
    procedure = Procedure(**data.model_dump())
    db.add(procedure)
    await db.flush()
    await registrar_auditoria(
        db, user_id=user_id, action="create", entity_type="procedure", entity_id=procedure.id, new_values=data.model_dump()
    )
    # Asignarle mano de obra e indirectos desde ya
    await costing_service.recalcular_asignaciones(db)
    return ProcedureRead.model_validate(await _get_or_404(db, procedure.id))


async def actualizar_procedimiento(
    db: AsyncSession, procedure_id: int, data: ProcedureWrite, user_id: uuid.UUID | None
) -> ProcedureRead:
    procedure = await _get_or_404(db, procedure_id)
    await _validar(db, data, exclude_id=procedure_id)

    new_values = data.model_dump()
    old_values = {k: getattr(procedure, k) for k in new_values}
    for key, value in new_values.items():
        setattr(procedure, key, value)
    await db.flush()

    changed = {k for k in new_values if old_values[k] != new_values[k]}
    if changed:
        await registrar_auditoria(
            db,
            user_id=user_id,
            action="update",
            entity_type="procedure",
            entity_id=procedure_id,
            old_values={k: old_values[k] for k in changed},
            new_values={k: new_values[k] for k in changed},
        )
    if changed & {"estimated_minutes", "is_active"}:
        await costing_service.recalcular_asignaciones(db)
    return ProcedureRead.model_validate(await _get_or_404(db, procedure_id))
