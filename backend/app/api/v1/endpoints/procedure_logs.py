"""Registro de exámenes realizados: descuenta insumos por FEFO y guarda el costo real.

- Registrar: admin, coordinador, auxiliar.
- Historial: admin, coordinador, gerencia, auditor ven todo; el auxiliar solo lo que él registró.
- Tarifa y margen son información financiera: se anulan para roles sin ese acceso.
"""

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_FINANZAS, ROLES_HISTORIAL_EXAMENES, ROLES_REGISTRO_EXAMENES, get_current_user, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.costing import (
    ExamBatchResult,
    ExamDetail,
    ExamPreview,
    ExamPreviewRequest,
    ExamRead,
    ProcedureLogBatchCreate,
    ProcedureLogCreate,
)
from app.services import costing_service
from app.services.exceptions import NotFoundError

router = APIRouter(dependencies=[Depends(get_current_user)])
registro = require_roles(*ROLES_REGISTRO_EXAMENES)
historial = require_roles(*ROLES_HISTORIAL_EXAMENES)

_FINANCIEROS = {"agreed_rate": None, "margin": None, "margin_percentage": None}


def _solo_propios(user: User) -> bool:
    return user.role == "auxiliar"


def _sin_finanzas(exam, user: User):
    return exam if user.role in ROLES_FINANZAS else exam.model_copy(update=_FINANCIEROS)


def _resultado(result: ExamBatchResult, user: User) -> ExamBatchResult:
    if user.role in ROLES_FINANZAS:
        return result
    return result.model_copy(
        update={
            "exams": [_sin_finanzas(e, user) for e in result.exams],
            "total_rate": None,
            "total_margin": None,
            "margin_percentage": None,
        }
    )


async def _registrar(db: AsyncSession, data: ProcedureLogCreate, user: User) -> ExamBatchResult:
    result = await costing_service.registrar_examenes(
        db, data.procedure_id, data.contract_id, data.quantity, data.performed_at, data.patient_id, data.notes, user.id
    )
    return _resultado(result, user)


@router.post("/preview", response_model=ExamPreview)
async def preview(data: ExamPreviewRequest, db: AsyncSession = Depends(get_db), user: User = Depends(registro)):
    """Antes de registrar: insumos a descontar, faltantes, costo estimado, tarifa y margen."""
    result = await costing_service.vista_previa_examen(
        db, data.procedure_id, data.contract_id, data.quantity, data.performed_at
    )
    if user.role not in ROLES_FINANZAS:
        result = result.model_copy(
            update={"agreed_rate": None, "total_rate": None, "estimated_margin": None, "estimated_margin_percentage": None}
        )
    return result


@router.post("/", response_model=ExamBatchResult, status_code=status.HTTP_201_CREATED)
async def create(data: ProcedureLogCreate, db: AsyncSession = Depends(get_db), user: User = Depends(registro)):
    """Registrar un examen (o varios iguales, hasta 50) con su consumo real por FEFO."""
    return await _registrar(db, data, user)


@router.post("/batch", response_model=ExamBatchResult, status_code=status.HTTP_201_CREATED)
async def create_batch(data: ProcedureLogBatchCreate, db: AsyncSession = Depends(get_db), user: User = Depends(registro)):
    """Varios exámenes del mismo procedimiento y contrato: crea un registro por examen.

    Cada uno tiene su propio consumo; si a mitad de la tanda se acaba un lote, los
    siguientes toman el próximo por FEFO. Todo o nada si falta stock.
    """
    return await _registrar(db, data, user)


@router.get("/", response_model=Page[ExamRead])
async def list_logs(
    db: AsyncSession = Depends(get_db),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    procedure_id: int | None = None,
    contract_id: int | None = None,
    performed_by: uuid.UUID | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
    user: User = Depends(historial),
):
    """Historial filtrable por fechas (hora de Bogotá), procedimiento, contrato y usuario."""
    if _solo_propios(user):
        performed_by = user.id
    result = await costing_service.listar_examenes(
        db, procedure_id, page, per_page, contract_id=contract_id,
        fecha_inicio=fecha_inicio, fecha_fin=fecha_fin, performed_by=performed_by,
    )
    result.data = [_sin_finanzas(e, user) for e in result.data]
    return result


@router.get("/{log_id}", response_model=ExamDetail)
async def get_log(log_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(historial)):
    """Detalle con el desglose de consumo: qué lote se usó, cuánto y a qué costo."""
    exam = await costing_service.obtener_examen(db, log_id)
    if _solo_propios(user) and not await costing_service.registrado_por(db, log_id, user.id):
        raise NotFoundError("Examen no encontrado")
    return _sin_finanzas(exam, user)
