"""Endpoints de contratos con EPS/aseguradoras, tarifas y su rentabilidad."""

from datetime import date

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ROLES_COSTEO_ESCRITURA, ROLES_FINANZAS, ROLES_REGISTRO_EXAMENES, ROLES_VER_CONTRATOS, get_current_user,
    require_roles,
)
from app.core.database import get_db
from app.models.user import User
from app.schemas.common import Page
from app.schemas.contract import ContractDetail, ContractListItem, ContractRead, ContractStatus, ContractWrite, RateCreate, RateRead, RateUpdate
from app.schemas.costing import ExamRead
from app.schemas.profitability import ContractProfitability, MonthPoint
from app.services import contract_service, costing_service, profitability_service

router = APIRouter(dependencies=[Depends(get_current_user)])
editor = require_roles(*ROLES_COSTEO_ESCRITURA)
finanzas = require_roles(*ROLES_FINANZAS)
lector = require_roles(*ROLES_VER_CONTRATOS)
# La lista también la usa el registro de exámenes (el auxiliar elige el contrato)
lector_lista = require_roles(*dict.fromkeys(ROLES_VER_CONTRATOS + ROLES_REGISTRO_EXAMENES))


@router.get("/", response_model=Page[ContractListItem])
async def list_contracts(
    db: AsyncSession = Depends(get_db),
    search: str | None = Query(None, max_length=100),
    status: ContractStatus | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
    user: User = Depends(lector_lista),
):
    """Contratos con # de tarifas y margen real. Sin `status` devuelve todos."""
    result = await contract_service.listar_contratos(db, search, status, page, per_page)
    if user.role not in ROLES_FINANZAS:
        # El margen real por EPS es información financiera
        result.data = [c.model_copy(update={"margin_percentage": None}) for c in result.data]
    return result


@router.get("/{contract_id}", response_model=ContractDetail)
async def get_contract(contract_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(lector)):
    """Contrato con sus tarifas vigentes y el margen frente al costo actual."""
    contrato = await contract_service.obtener_contrato(db, contract_id)
    if user.role not in ROLES_FINANZAS:
        contrato.rates = [r.model_copy(update={"margin": None, "margin_percentage": None}) for r in contrato.rates]
    return contrato


@router.post("/", response_model=ContractRead, status_code=status.HTTP_201_CREATED)
async def create_contract(data: ContractWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await contract_service.crear_contrato(db, data, user.id)


@router.put("/{contract_id}", response_model=ContractRead)
async def update_contract(contract_id: int, data: ContractWrite, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await contract_service.actualizar_contrato(db, contract_id, data, user.id)


# --- Tarifas ---

@router.post("/{contract_id}/rates", response_model=RateRead, status_code=status.HTTP_201_CREATED)
async def add_rate(contract_id: int, data: RateCreate, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await contract_service.agregar_tarifa(db, contract_id, data, user.id)


@router.put("/rates/{rate_id}", response_model=RateRead)
async def update_rate(rate_id: int, data: RateUpdate, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await contract_service.actualizar_tarifa(db, rate_id, data, user.id)


@router.delete("/rates/{rate_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rate(rate_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    await contract_service.eliminar_tarifa(db, rate_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Rentabilidad real del contrato (procedure_logs) ---

@router.get("/{contract_id}/profitability", response_model=ContractProfitability, dependencies=[Depends(finanzas)])
async def contract_profitability(
    contract_id: int,
    db: AsyncSession = Depends(get_db),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
):
    return await profitability_service.rentabilidad_por_contrato(db, contract_id, fecha_inicio, fecha_fin)


@router.get("/{contract_id}/exams", response_model=Page[ExamRead], dependencies=[Depends(finanzas)])
async def contract_exams(
    contract_id: int,
    db: AsyncSession = Depends(get_db),
    fecha_inicio: date | None = None,
    fecha_fin: date | None = None,
    page: int = Query(1, ge=1),
    per_page: int = Query(25, ge=1, le=200),
):
    """Exámenes realizados bajo el contrato, con costo, tarifa y margen."""
    return await costing_service.listar_examenes(
        db, None, page, per_page, contract_id=contract_id, fecha_inicio=fecha_inicio, fecha_fin=fecha_fin
    )


@router.get("/{contract_id}/trend", response_model=list[MonthPoint], dependencies=[Depends(finanzas)])
async def contract_trend(contract_id: int, db: AsyncSession = Depends(get_db), meses: int = Query(12, ge=1, le=36)):
    """Evolución mensual del margen del contrato."""
    return await profitability_service.tendencia_rentabilidad(db, contract_id, meses)
