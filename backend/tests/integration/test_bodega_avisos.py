"""Bodega 2.ª parte (migración 015): avisos, facturas, recepción por nevera con temperatura de
llegada y Kardex con el formato del laboratorio. Transacción que siempre se revierte (conftest)."""

import io
import uuid
from datetime import timedelta

import openpyxl
import pytest
import pytest_asyncio
from sqlalchemy import select

from app.models.lab import BacteriologistSection, KardexEntry, SupplyNotice
from app.models.lot import Lot
from app.models.product import LabSection, Product, Warehouse
from app.models.supplier import Supplier, SupplierProduct
from app.models.user import User
from app.schemas.lab import NoticeCreate
from app.schemas.purchase import OrderItemWrite, OrderWrite, ReceiveLine, ReceiveRequest
from app.services import invoice_service, kardex_service, notice_service, purchase_order_service
from app.services.exceptions import ServiceError
from app.utils.dates import hoy_bogota


def _u(rol: str) -> User:
    return User(id=uuid.uuid4(), email=f"av-{uuid.uuid4().hex[:8]}@prueba.local", password_hash="x",
                full_name=f"Prueba {rol}", role=rol, is_active=True)


@pytest_asyncio.fixture
async def esc(db):
    suf = uuid.uuid4().hex[:6].upper()
    sec = LabSection(name=f"Especiales E2E {suf}")
    bact, jair, eli, pilar = _u("bacteriologo"), _u("auxiliar"), _u("estadistica"), _u("coordinador")
    bodega = Warehouse(name=f"Bodega E2E {suf}")
    nevera = Warehouse(name=f"Nevera E2E {suf}", temperature_controlled=True, temperature_min=2, temperature_max=8)
    db.add_all([sec, bact, jair, eli, pilar, bodega, nevera])
    await db.flush()
    db.add(BacteriologistSection(user_id=bact.id, section_id=sec.id, is_primary=True))
    tsh = Product(internal_code=f"E2E-TSH-{suf}", name=f"TSH E2E {suf}", section_id=sec.id, is_active=True,
                  product_type="reactivo", risk_class="II", requires_refrigeration=True,
                  storage_temperature_min=2, storage_temperature_max=8, units_per_presentation=100)
    qc = Product(internal_code=f"E2E-QC-{suf}", name=f"QC TSH E2E {suf}", section_id=sec.id, is_active=True,
                 product_type="control")
    db.add_all([tsh, qc])
    await db.flush()
    return {"bact": bact, "jair": jair, "eli": eli, "pilar": pilar, "sec": sec, "bodega": bodega,
            "nevera": nevera, "tsh": tsh, "qc": qc, "suf": suf}


@pytest.mark.asyncio
async def test_aviso_del_bacteriologo_llega_a_bodega_y_se_escala_a_pilar_y_elizabeth(db, esc):
    e = esc
    aviso = await notice_service.crear(db, NoticeCreate(kind="por_agotarse", product_id=e["tsh"].id,
                                                        message="Queda una caja de TSH"), e["bact"])
    assert aviso["target_roles"] == ["auxiliar"] and aviso["section_id"] == e["sec"].id
    with pytest.raises(ServiceError):  # el bacteriólogo no avisa «hace falta pedir»
        await notice_service.crear(db, NoticeCreate(kind="faltante", message="Pedir TSH"), e["bact"])

    recibidos = await notice_service.listar(db, e["jair"], "abierto")
    mio = next(n for n in recibidos if n["id"] == aviso["id"])
    assert mio["can_attend"] and mio["can_escalate"]
    assert all(n["id"] != aviso["id"] for n in await notice_service.listar(db, e["eli"]))  # a Elizabeth no le llega
    with pytest.raises(ServiceError):  # Elizabeth no lo puede atender
        await notice_service.atender(db, aviso["id"], "ok", e["eli"])

    escalado = await notice_service.escalar(db, aviso["id"], "Hay que pedir TSH para el mes", e["jair"])
    assert escalado["priority"] == "importante" and set(escalado["target_roles"]) == {"coordinador", "estadistica"}
    assert escalado["parent_id"] == aviso["id"]
    assert (await db.get(SupplyNotice, aviso["id"])).status == "atendido"
    cuenta = await notice_service.abiertos(db, e["eli"])
    assert cuenta["open"] >= 1 and cuenta["important"] >= 1
    hecho = await notice_service.atender(db, escalado["id"], "Va en el pedido de enero", e["eli"])
    assert hecho["status"] == "atendido" and hecho["attended_by"] == e["eli"].full_name
    with pytest.raises(ServiceError):  # no se atiende dos veces
        await notice_service.atender(db, escalado["id"], None, e["pilar"])


@pytest.mark.asyncio
async def test_recepcion_por_nevera_con_temperatura_y_factura_con_aviso(db, esc):
    e = esc
    prov = Supplier(code=f"PROV-AV-{e['suf']}", business_name=f"Proveedor AV {e['suf']}")
    db.add(prov)
    await db.flush()
    db.add(SupplierProduct(supplier_id=prov.id, product_id=e["tsh"].id, unit_price=900000))
    db.add(SupplierProduct(supplier_id=prov.id, product_id=e["qc"].id, unit_price=100000))
    await db.flush()
    pedido = await purchase_order_service.crear_pedido(db, OrderWrite(supplier_id=prov.id, items=[
        OrderItemWrite(product_id=e["tsh"].id, quantity=2, unit_price=900000),
        OrderItemWrite(product_id=e["qc"].id, quantity=1, unit_price=100000)]), e["pilar"].id)
    await purchase_order_service.enviar_a_aprobacion(db, pedido.id, e["pilar"].id)
    det = await purchase_order_service.aprobar(db, pedido.id, e["pilar"].id)
    it = {i.product_id: i.id for i in det.items}
    vence = hoy_bogota() + timedelta(days=200)
    await purchase_order_service.recibir(db, pedido.id, ReceiveRequest(warehouse_id=e["bodega"].id, lines=[
        ReceiveLine(item_id=it[e["tsh"].id], quantity=2, lot_number="E2E-FRIO", expiry_date=vence,
                    warehouse_id=e["nevera"].id, arrival_temperature=9.5),
        ReceiveLine(item_id=it[e["qc"].id], quantity=1, lot_number="E2E-QC", expiry_date=vence),
    ]), e["jair"].id)
    frio = await db.scalar(select(Lot).where(Lot.product_id == e["tsh"].id))
    qc = await db.scalar(select(Lot).where(Lot.product_id == e["qc"].id))
    assert frio.warehouse_id == e["nevera"].id and float(frio.arrival_temperature) == 9.5
    assert "FUERA del rango" in frio.notes
    assert qc.warehouse_id == e["bodega"].id and qc.arrival_temperature is None

    with pytest.raises(ServiceError):  # solo PDF o imagen
        await invoice_service.subir(db, content=b"x", file_name="f.exe", content_type="application/octet-stream",
                                    order_id=pedido.id, invoice_number=None, notes=None, user_id=e["jair"].id)
    pdf = b"%PDF-1.4 factura de prueba"
    f = await invoice_service.subir(db, content=pdf, file_name="C:\\fotos\\FE-123.pdf", content_type="application/pdf",
                                    order_id=pedido.id, invoice_number="FE-123", notes="Llegó completa",
                                    user_id=e["jair"].id)
    assert f["file_name"] == "FE-123.pdf" and f["order_number"] == pedido.order_number
    assert [x["id"] for x in await invoice_service.listar(db, pedido.id)] == [f["id"]]
    aviso = next(n for n in await notice_service.listar(db, e["eli"], "abierto") if n["invoice_id"] == f["id"])
    assert aviso["kind"] == "factura" and aviso["order_number"] == pedido.order_number
    contenido, tipo, nombre = await invoice_service.descargar(db, f["id"], e["eli"].id)
    assert contenido == pdf and tipo == "application/pdf" and nombre == "FE-123.pdf"


@pytest.mark.asyncio
async def test_kardex_con_formato_del_laboratorio(db, esc):
    e = esc
    hoy = hoy_bogota()
    lote_a = Lot(product_id=e["tsh"].id, lot_number="E2E-A", warehouse_id=e["nevera"].id, initial_quantity=3,
                 current_quantity=3, unit_cost=1, expiry_date=hoy + timedelta(days=20))
    lote_b = Lot(product_id=e["tsh"].id, lot_number="E2E-B", warehouse_id=e["nevera"].id, initial_quantity=3,
                 current_quantity=3, unit_cost=1, expiry_date=hoy + timedelta(days=200))
    db.add_all([lote_a, lote_b])
    await db.flush()
    dia = hoy.replace(day=1)
    db.add_all([
        KardexEntry(user_id=e["bact"].id, product_id=e["tsh"].id, lot_id=lote_b.id, entry_date=dia, entry_type="ingreso", quantity=2, created_by=e["bact"].id),
        KardexEntry(user_id=e["bact"].id, product_id=e["tsh"].id, lot_id=lote_a.id, entry_date=dia, entry_type="ingreso", quantity=1, created_by=e["bact"].id),
        KardexEntry(user_id=e["bact"].id, product_id=e["tsh"].id, entry_date=dia, entry_type="salida", quantity=2, created_by=e["bact"].id),
    ])
    await db.flush()
    grid = await kardex_service.cuadricula_mensual(db, e["bact"], hoy.year, hoy.month)
    filas = {r["product_id"]: r for r in grid["rows"]}
    # el control sin movimientos también aparece (como en el Excel), después de los reactivos
    assert e["qc"].id in filas and filas[e["qc"].id]["closing_balance"] == 0
    orden = [r["product_id"] for r in grid["rows"]]
    assert orden.index(e["tsh"].id) < orden.index(e["qc"].id)
    tsh = filas[e["tsh"].id]
    assert tsh["risk_class"] == "II" and tsh["product_type_label"] == "Reactivos"
    # FEFO: las 2 salidas gastan primero el lote A (1) y 1 del B → queda 1 del B
    assert [(x["lot_number"], x["quantity"]) for x in tsh["lots"]] == [("E2E-B", 1)]

    content, archivo = await kardex_service.exportar_excel(db, e["bact"], hoy.year, hoy.month)
    assert archivo.startswith("kardex_prueba_bacteriologo_")
    ws = openpyxl.load_workbook(io.BytesIO(content)).active
    textos = [c.value for row in ws.iter_rows(max_row=40) for c in row if isinstance(c.value, str)]
    assert "FORMATO KARDEX LABORATORIO CLÍNICO" in textos and "REACTIVOS" in textos and "CONTROLES" in textos
    assert any("AD-LAB-FOK-01" in t for t in textos) and "E2E-B" in textos
