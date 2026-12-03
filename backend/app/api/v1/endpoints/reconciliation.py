"""Conciliación mensual: consumo esperado (producción × receta) vs salidas reales."""

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ROLES_PRODUCCION, ROLES_VER_PRODUCCION, require_roles
from app.core.database import get_db
from app.models.user import User
from app.schemas.lab import JustifyIn
from app.services import reconciliation_service
from app.services.audit_service import registrar_auditoria
from app.services.reconciliation_pdf import generar_acta_pdf

router = APIRouter()
editor = require_roles(*ROLES_PRODUCCION)


@router.post("/generate/{year}/{month}")
async def generate(year: int, month: int, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await reconciliation_service.generar(db, year, month, user.id)


@router.get("/{year}/{month}", dependencies=[Depends(require_roles(*ROLES_VER_PRODUCCION))])
async def get_reconciliation(year: int, month: int, db: AsyncSession = Depends(get_db)):
    return await reconciliation_service.obtener(db, year, month)


@router.get("/{year}/{month}/report/pdf")
async def report_pdf(
    year: int, month: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles(*ROLES_VER_PRODUCCION)),
):
    """Acta de hallazgos en PDF: solo productos con diferencia, resumen y espacio para firmas."""
    data = await reconciliation_service.obtener(db, year, month)
    content = generar_acta_pdf(data)
    filename = f"acta_hallazgos_{year}-{month:02d}.pdf"
    await registrar_auditoria(
        db, user_id=user.id, action="export", entity_type="report", entity_id=None,
        new_values={"reporte": "Acta de hallazgos", "archivo": filename, "filtros": [data["label"]]},
        description=f"{user.full_name} descargó el acta de hallazgos de la conciliación de {data['label']} (PDF).",
    )
    return Response(content=content, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.put("/{rec_id}/justify")
async def justify(rec_id: int, data: JustifyIn, db: AsyncSession = Depends(get_db), user: User = Depends(editor)):
    return await reconciliation_service.justificar(db, rec_id, data, user.id)
