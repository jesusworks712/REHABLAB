"""Flujos de inventario de punta a punta sobre los servicios reales: FEFO, pedido de compra
(enviar, devolver, aprobar, recibir), traslado bodega → nevera y conteo físico con ajuste.

Usa la base de desarrollo dentro de una transacción que SIEMPRE se revierte (los servicios no
hacen commit; lo hace la sesión de la petición). Crea su propio producto, proveedor y usuario con
códigos E2E-…; no deja rastro. Si la base no está disponible, las pruebas se omiten.

Invariante que se revisa en todos: el saldo de cada lote = suma de sus movimientos.
"""

import uuid
from datetime import timedelta

import pytest
import pytest_asyncio
from sqlalchemy import func, select, text

from app.models.lot import Lot
from app.models.product import Product, Warehouse
from app.models.supplier import Supplier, SupplierProduct
from app.models.user import User
from app.schemas.inventory import MovementCreate
from app.schemas.lab import TransferCreate
from app.schemas.lot import LotCreate
from app.schemas.purchase import OrderItemWrite, OrderWrite, ReceiveLine, ReceiveRequest
from app.services import inventory_service, lot_service, physical_count_service, purchase_order_service, transfer_service
from app.services.exceptions import ServiceError
from app.utils.dates import hoy_bogota

ENTRAN = "('entrada','ajuste_entrada','traslado_entrada','devolucion')"


@pytest_asyncio.fixture
async def base(db):
    """Usuario, producto y dos bodegas (las existentes o unas de prueba)."""
    sufijo = uuid.uuid4().hex[:6].upper()
    user = User(id=uuid.uuid4(), email=f"e2e-{sufijo.lower()}@prueba.local", password_hash="x",
                full_name="Prueba E2E", role="admin", is_active=True)
    prod = Product(internal_code=f"E2E-{sufijo}", name=f"Reactivo E2E {sufijo}", stock_minimum=5, stock_maximum=50,
                   units_per_presentation=10, is_active=True)
    db.add_all([user, prod])
    bodegas = list((await db.scalars(select(Warehouse).where(Warehouse.is_active).order_by(Warehouse.id).limit(2))).all())
    while len(bodegas) < 2:
        w = Warehouse(name=f"Bodega E2E {sufijo} {len(bodegas)}")
        db.add(w)
        bodegas.append(w)
    await db.flush()
    return {"user": user, "prod": prod, "b1": bodegas[0], "b2": bodegas[1], "sufijo": sufijo}


async def _lote(db, base, numero: str, cantidad: float, dias: int, bodega=None, costo: float = 1000) -> int:
    lote = await lot_service.crear_lote(db, LotCreate(
        product_id=base["prod"].id, lot_number=numero, warehouse_id=(bodega or base["b1"]).id,
        initial_quantity=cantidad, unit_cost=costo, expiry_date=hoy_bogota() + timedelta(days=dias),
    ), base["user"].id)
    return lote.id


async def _saldo(db, lot_id: int) -> float:
    return float(await db.scalar(select(Lot.current_quantity).where(Lot.id == lot_id)))


async def _sin_descuadres(db, product_id: int) -> None:
    """Saldo de cada lote del producto = suma de sus movimientos (entradas − salidas)."""
    malos = (await db.execute(text(f"""
        SELECT l.lot_number, l.current_quantity,
               COALESCE(SUM(CASE WHEN m.movement_type IN {ENTRAN} THEN m.quantity ELSE -m.quantity END), 0) AS movs
        FROM lots l LEFT JOIN inventory_movements m ON m.lot_id = l.id
        WHERE l.product_id = :p GROUP BY l.id HAVING ABS(l.current_quantity - COALESCE(SUM(
            CASE WHEN m.movement_type IN {ENTRAN} THEN m.quantity ELSE -m.quantity END), 0)) > 0.001
    """), {"p": product_id})).all()
    assert malos == [], f"Lotes descuadrados: {malos}"
    assert await db.scalar(text("SELECT count(*) FROM lots WHERE product_id = :p AND current_quantity < 0"),
                           {"p": product_id}) == 0


@pytest.mark.asyncio
async def test_salida_fefo_toma_primero_el_que_vence_antes(db, base):
    tarde = await _lote(db, base, "E2E-TARDE", 10, 200)
    pronto = await _lote(db, base, "E2E-PRONTO", 10, 100)
    await inventory_service.registrar_movimiento(
        db, MovementCreate(movement_type="salida", quantity=12, product_id=base["prod"].id), base["user"].id)
    assert await _saldo(db, pronto) == 0
    assert await _saldo(db, tarde) == 8
    await _sin_descuadres(db, base["prod"].id)


@pytest.mark.asyncio
async def test_salida_mayor_al_stock_se_rechaza_sin_tocar_lotes(db, base):
    lote = await _lote(db, base, "E2E-UNO", 5, 100)
    with pytest.raises(ServiceError):
        await inventory_service.registrar_movimiento(
            db, MovementCreate(movement_type="salida", quantity=6, product_id=base["prod"].id), base["user"].id)
    assert await _saldo(db, lote) == 5


@pytest.mark.asyncio
async def test_pedido_de_compra_ciclo_completo(db, base):
    u = base["user"].id
    prov = Supplier(code=f"PROV-E2E-{base['sufijo']}", business_name=f"Proveedor E2E {base['sufijo']}")
    db.add(prov)
    await db.flush()
    db.add(SupplierProduct(supplier_id=prov.id, product_id=base["prod"].id, unit_price=1500))
    await db.flush()

    pedido = await purchase_order_service.crear_pedido(db, OrderWrite(
        supplier_id=prov.id, items=[OrderItemWrite(product_id=base["prod"].id, quantity=5, unit_price=1500)], tax_rate=19,
    ), u)
    oid = pedido.id
    assert (await purchase_order_service.enviar_a_aprobacion(db, oid, u)).status == "pendiente_aprobacion"
    assert (await purchase_order_service.rechazar(db, oid, "Revisar cantidades", u)).status == "borrador"
    await purchase_order_service.enviar_a_aprobacion(db, oid, u)
    detalle = await purchase_order_service.aprobar(db, oid, u)
    assert detalle.status == "aprobado"
    with pytest.raises(ServiceError):
        await purchase_order_service.aprobar(db, oid, u)  # no se aprueba dos veces

    item = detalle.items[0].id
    vence = hoy_bogota() + timedelta(days=300)
    parcial = await purchase_order_service.recibir(db, oid, ReceiveRequest(
        warehouse_id=base["b1"].id, lines=[ReceiveLine(item_id=item, quantity=2, lot_number="E2E-PO1", expiry_date=vence)]), u)
    assert parcial.status == "parcialmente_recibido"
    with pytest.raises(ServiceError):  # más de lo que falta por recibir
        await purchase_order_service.recibir(db, oid, ReceiveRequest(
            warehouse_id=base["b1"].id, lines=[ReceiveLine(item_id=item, quantity=4, lot_number="E2E-PO2", expiry_date=vence)]), u)
    final = await purchase_order_service.recibir(db, oid, ReceiveRequest(
        warehouse_id=base["b1"].id, lines=[ReceiveLine(item_id=item, quantity=3, lot_number="E2E-PO2", expiry_date=vence)]), u)
    assert final.status == "recibido"

    lotes = (await db.execute(select(Lot.lot_number, Lot.current_quantity, Lot.purchase_order_item_id)
                              .where(Lot.product_id == base["prod"].id).order_by(Lot.lot_number))).all()
    assert [(n, float(q)) for n, q, _ in lotes] == [("E2E-PO1", 2), ("E2E-PO2", 3)]
    assert all(i == item for *_, i in lotes)  # cada lote queda enlazado a la línea del pedido
    await _sin_descuadres(db, base["prod"].id)


@pytest.mark.asyncio
async def test_traslado_bodega_a_nevera_mueve_el_saldo(db, base):
    origen = await _lote(db, base, "E2E-TR", 10, 200)
    t = await transfer_service.solicitar(db, TransferCreate(lot_id=origen, to_warehouse_id=base["b2"].id, quantity=3), base["user"].id)
    await transfer_service.confirmar(db, t["id"], base["user"].id)
    saldos = (await db.execute(select(Lot.warehouse_id, Lot.current_quantity)
                               .where(Lot.product_id == base["prod"].id, Lot.lot_number == "E2E-TR"))).all()
    assert {w: float(q) for w, q in saldos} == {base["b1"].id: 7, base["b2"].id: 3}
    with pytest.raises(ServiceError):  # a la misma bodega no
        await transfer_service.solicitar(db, TransferCreate(lot_id=origen, to_warehouse_id=base["b1"].id, quantity=1), base["user"].id)
    await _sin_descuadres(db, base["prod"].id)


@pytest.mark.asyncio
async def test_conteo_fisico_exige_justificar_y_el_ajuste_es_manual_y_unico(db, base):
    # Bodega propia: el conteo toma TODOS los lotes de la bodega y no se mezcla con datos reales
    nevera = Warehouse(name=f"Nevera E2E {base['sufijo']}")
    db.add(nevera)
    await db.flush()
    lote = await _lote(db, base, "E2E-CNT", 10, 200, bodega=nevera)

    conteo = await physical_count_service.crear(db, nevera.id, None, None, base["user"].id)
    items = conteo["items"]
    assert len(items) == 1 and float(items[0]["system_quantity"]) == 10
    with pytest.raises(ServiceError):  # sin contar no se finaliza
        await physical_count_service.finalizar(db, conteo["id"], base["user"].id)

    await physical_count_service.guardar(db, conteo["id"], [{"id": items[0]["id"], "counted_quantity": 9}], base["user"].id)
    with pytest.raises(ServiceError):  # diferencia sin justificar
        await physical_count_service.finalizar(db, conteo["id"], base["user"].id)
    await physical_count_service.guardar(db, conteo["id"], [{"id": items[0]["id"], "counted_quantity": 9, "notes": "Rotura"}], base["user"].id)
    await physical_count_service.finalizar(db, conteo["id"], base["user"].id)

    assert await _saldo(db, lote) == 10  # finalizar NO corrige el inventario
    await physical_count_service.aplicar_ajuste(db, items[0]["id"], "Ajuste por rotura", base["user"].id)
    assert await _saldo(db, lote) == 9
    with pytest.raises(ServiceError):
        await physical_count_service.aplicar_ajuste(db, items[0]["id"], "Otra vez", base["user"].id)
    await _sin_descuadres(db, base["prod"].id)


@pytest.mark.asyncio
async def test_registro_de_examenes_guarda_costo_real_por_lote_y_es_todo_o_nada(db, base):
    """Receta: 2 unidades por examen. Lote A (vence antes): 3 a $1.000; lote B: 10 a $2.000.
    Examen 1 = 2 de A ($2.000); examen 2 = 1 de A + 1 de B ($3.000): el lote cambia a mitad de tanda."""
    from app.models.contract import Contract, ContractProcedureRate
    from app.models.procedure import Procedure, ProcedureLog, ProcedureRecipe
    from app.services import costing_service

    hoy = hoy_bogota()
    proc = Procedure(cups_code=f"E2E{base['sufijo']}", name=f"Examen E2E {base['sufijo']}", is_active=True)
    con = Contract(entity_name=f"EPS E2E {base['sufijo']}", start_date=hoy - timedelta(days=30), status="activo")
    db.add_all([proc, con])
    await db.flush()
    db.add_all([
        ProcedureRecipe(procedure_id=proc.id, product_id=base["prod"].id, quantity_per_test=2, is_required=True),
        ContractProcedureRate(contract_id=con.id, procedure_id=proc.id, agreed_rate=20000, effective_from=hoy - timedelta(days=30)),
    ])
    await db.flush()
    a = await _lote(db, base, "E2E-EXA", 3, 60, costo=1000)
    b = await _lote(db, base, "E2E-EXB", 10, 200, costo=2000)

    res = await costing_service.registrar_examenes(db, proc.id, con.id, 2, None, None, None, base["user"].id)
    assert res.count == 2
    logs = (await db.execute(select(ProcedureLog.direct_material_cost, ProcedureLog.agreed_rate)
                             .where(ProcedureLog.procedure_id == proc.id).order_by(ProcedureLog.id))).all()
    assert [float(c) for c, _ in logs] == [2000, 3000]
    assert all(float(r) == 20000 for _, r in logs)  # la tarifa vigente queda guardada
    assert await _saldo(db, a) == 0 and await _saldo(db, b) == 9

    with pytest.raises(ServiceError):  # 5 exámenes = 10 unidades; solo quedan 9
        await costing_service.registrar_examenes(db, proc.id, con.id, 5, None, None, None, base["user"].id)
    assert await db.scalar(select(func.count()).select_from(ProcedureLog).where(ProcedureLog.procedure_id == proc.id)) == 2
    assert await _saldo(db, b) == 9  # todo o nada: no se descontó nada
    await _sin_descuadres(db, base["prod"].id)
