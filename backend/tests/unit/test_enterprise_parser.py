"""Parser de los informes de Enterprise: los dos formatos y los casos vistos en archivos reales."""

from datetime import date
from io import BytesIO

import pytest
from openpyxl import Workbook

from app.utils.enterprise_parser import (
    PLANO, POR_AREA, POR_LABORATORIO, EnterpriseFormatError, detectar_formato, leer_libro,
)

PIE = "Informe generado por: ECLAVIJO, 31/10/2026, 11:07:28"


def _poner(ws, fila: int, col: int, valor) -> None:
    ws.cell(row=fila, column=col, value=valor)


def _hoja_por_area(ws, inicio="01/10/2026", fin="31/10/2026") -> None:
    _poner(ws, 4, 1, "REHABILITAR SAS (RHB)")
    _poner(ws, 6, 1, "Estadísticas por:  Área")
    _poner(ws, 7, 1, "Fecha inicial:")
    _poner(ws, 7, 2, inicio)
    _poner(ws, 7, 8, "Fecha final:")
    _poner(ws, 7, 13, fin)
    _poner(ws, 10, 12, "Pruebas")
    _poner(ws, 10, 15, "Órdenes")
    _poner(ws, 10, 18, "Precio paciente")
    filas = [
        (12, 1, "QUIM QUIMICA"),
        (14, 5, "903818 COLESTEROL TOTAL", 3535, 3535, 1475000),
        (17, 5, "9038172 COLESTEROL DE BAJA DENSIDAD [LDL] AUTOMATIZADO CON PERFIL COMPLETO", 1368, 1368, 0),
        (20, 5, "903859 POTASIO EN SUERO U OTROS FLUIDOS", 73, 73, 22000),
        (22, 3, "Total pruebas grupo", None, None, None),
        (30, 1, PIE),  # pie de página: se repite en cada página, no es el final
        (33, 5, "903859 POTASIO EN SUERO U OTROS FLUIDOS", 50, 50, 0),  # misma área tras el salto de página
        (36, 1, "PBA ESP PRUEBAS ESPECIALES"),
        (38, 5, "906317 HEPATITIS B  ANTIGENO DE SUPERFICIE [Ag HBs]", 1090, 1090, 232000),
        (41, 1, "P RAP PRUEBAS RAPIDAS"),
        (43, 5, "906317 HEPATITIS B  ANTIGENO DE SUPERFICIE [Ag HBs]", 17, 17, 0),
        (50, 1, PIE),
    ]
    for f in filas:
        if len(f) == 3:
            _poner(ws, f[0], f[1], f[2])
        else:
            r, c, examen, pruebas, ordenes, precio = f
            _poner(ws, r, c, examen)
            if pruebas is not None:
                _poner(ws, r, 12, pruebas)
                _poner(ws, r, 15, ordenes)
                _poner(ws, r, 18, precio)


def _hoja_por_laboratorio(ws) -> None:
    _poner(ws, 4, 1, "REHABILITAR SAS (RHB)")
    _poner(ws, 6, 1, "Estadísticas por:  Laboratorio,Pruebas")
    _poner(ws, 7, 1, "Fecha inicial:")
    _poner(ws, 7, 5, "01/04/2026")
    _poner(ws, 7, 11, "Fecha final:")
    _poner(ws, 7, 16, "30/04/2026")
    _poner(ws, 10, 15, "Pruebas")
    _poner(ws, 10, 18, "Órdenes")
    _poner(ws, 10, 21, "Precio paciente")
    _poner(ws, 12, 1, "1 LABORATORIO CLINICO  REHABILITAR SAS")
    for base, examen, pruebas, precio in ((14, "903818 COLESTEROL TOTAL", 3318, 1006700),
                                          (21, "906039 TREPONEMA PALLIDUM ANTICUERPOS", 1429, 62000)):
        _poner(ws, base, 2, examen)
        _poner(ws, base + 2, 8, examen)
        _poner(ws, base + 2, 15, pruebas)
        _poner(ws, base + 2, 18, pruebas)
        _poner(ws, base + 2, 21, precio)
        _poner(ws, base + 5, 3, "Subtotal")  # los totales vienen como texto: no se cuentan
        _poner(ws, base + 5, 4, examen)
        _poner(ws, base + 5, 15, str(pruebas))
        _poner(ws, base + 5, 21, precio)
    _poner(ws, 40, 1, "Informe generado por: ECLAVIJO, 23/06/2026, 14:14:35")


def _libro(*hojas) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for titulo, llenar in hojas:
        ws = wb.create_sheet(titulo)
        if llenar:
            llenar(ws)
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_detectar_formato():
    assert detectar_formato("Estadísticas por:  Área") == POR_AREA
    assert detectar_formato("Estadísticas por:  Laboratorio,Pruebas") == POR_LABORATORIO
    assert detectar_formato("PORTAFOLIO") is None


def test_formato_por_area():
    hojas, otras, _ = leer_libro(_libro(("OCTUBRE", _hoja_por_area), ("PORTAFOLIO", None)), "octubre.xlsx")
    assert otras == ["PORTAFOLIO"]
    (h,) = hojas
    assert h.formato == POR_AREA
    assert (h.fecha_inicio, h.fecha_fin) == (date(2026, 10, 1), date(2026, 10, 31))
    assert h.mes_completo and h.periodo == (2026, 10)
    assert h.usuario == "ECLAVIJO"
    filas = {(f.cups, f.area): f for f in h.filas}
    # CUPS de 7 dígitos: código completo, sin cortarlo a 6
    assert ("9038172", "QUIM QUIMICA") in filas
    # El pie de página no corta la lectura y el CUPS repetido en la misma área se suma
    assert filas[("903859", "QUIM QUIMICA")].pruebas == 123
    # Mismo CUPS en dos áreas: una fila por área
    assert filas[("906317", "PBA ESP PRUEBAS ESPECIALES")].pruebas == 1090
    assert filas[("906317", "P RAP PRUEBAS RAPIDAS")].pruebas == 17
    assert filas[("903818", "QUIM QUIMICA")].precio_paciente == 1475000
    assert h.pruebas == 3535 + 1368 + 123 + 1090 + 17


def test_formato_por_laboratorio():
    (h,), _, _ = leer_libro(_libro(("ABRIL", _hoja_por_laboratorio)), "abril.xlsx")
    assert h.formato == POR_LABORATORIO
    assert h.periodo == (2026, 4)
    assert {f.cups: f.pruebas for f in h.filas} == {"903818": 3318, "906039": 1429}  # sin contar los Subtotal
    assert all(f.area is None for f in h.filas)
    assert h.ordenes == 3318 + 1429


def test_mes_incompleto_y_varias_hojas():
    hojas, _, _ = leer_libro(
        _libro(("JULIO 1 AL 22", lambda ws: _hoja_por_area(ws, "01/07/2026", "22/07/2026")),
               ("ABRIL", _hoja_por_laboratorio)),
        "libro.xlsx",
    )
    assert [h.periodo for h in hojas] == [(2026, 7), (2026, 4)]
    assert not hojas[0].mes_completo


def test_rechaza_periodo_de_dos_meses():
    with pytest.raises(EnterpriseFormatError, match="un solo mes"):
        leer_libro(_libro(("X", lambda ws: _hoja_por_area(ws, "15/09/2026", "14/10/2026"))), "x.xlsx")


def test_rechaza_archivo_sin_hojas_enterprise():
    with pytest.raises(EnterpriseFormatError, match="ninguna hoja"):
        leer_libro(_libro(("PORTAFOLIO", None)), "portafolio.xlsx")


def test_rechaza_extension_y_archivo_danado():
    with pytest.raises(EnterpriseFormatError, match=".xlsx"):
        leer_libro(b"a,b", "datos.csv")
    with pytest.raises(EnterpriseFormatError, match="no se pudo abrir"):
        leer_libro(b"esto no es un excel", "roto.xlsx")


# ------------------------------------------------------------------------------------------------
# Addendum (archivo real de octubre 2026): totales por área, páginas, hoja plana, filas partidas
# ------------------------------------------------------------------------------------------------

def _hoja_octubre(ws, total_quim="3540", ordenes_hongos=22) -> None:
    """Como el export real: "Página N de X", encabezados repetidos, totales como texto."""
    _poner(ws, 6, 1, "Estadísticas por:  Área")
    _poner(ws, 7, 1, "Fecha inicial:")
    _poner(ws, 7, 2, "01/10/2026")
    _poner(ws, 7, 8, "Fecha final:")
    _poner(ws, 7, 13, "31/10/2026")
    for r in (10, 30):  # el encabezado de columnas se repite
        _poner(ws, r, 12, "Pruebas")
        _poner(ws, r, 15, "Órdenes")
        _poner(ws, r, 18, "Precio paciente")
    _poner(ws, 12, 1, "QUIM QUIMICA")
    _poner(ws, 14, 5, "903818 COLESTEROL TOTAL")
    _poner(ws, 14, 12, "3318")             # número como texto
    _poner(ws, 14, 15, "3318")
    _poner(ws, 14, 18, "1.475.000")         # con puntos de miles
    _poner(ws, 17, 5, "9038172 COLESTEROL DE BAJA DENSIDAD [LDL] AUTOMATIZADO CON PERFIL COMPLETO")
    _poner(ws, 18, 12, 222)                 # valores en la fila siguiente al nombre
    _poner(ws, 18, 15, 222)
    _poner(ws, 18, 18, 0)
    _poner(ws, 20, 1, "Total pruebas grupo")
    _poner(ws, 20, 3, "QUIM QUIMICA")
    _poner(ws, 20, 12, total_quim)
    _poner(ws, 20, 15, "3540")
    _poner(ws, 20, 18, 1475000)
    _poner(ws, 25, 16, "Página 1 de 2")
    _poner(ws, 26, 1, PIE)
    _poner(ws, 32, 1, "mic MYCOBACTERIAS")
    _poner(ws, 34, 5, "9013051 EXAMEN DIRECTO PARA HONGOS (KOH)1")
    _poner(ws, 34, 12, 17)
    _poner(ws, 34, 15, ordenes_hongos)
    _poner(ws, 34, 18, 0)
    _poner(ws, 35, 5, "9013052 EXAMEN DIRECTO PARA HONGOS (KOH)2")
    _poner(ws, 35, 12, 5)
    _poner(ws, 35, 15, 5)
    _poner(ws, 35, 18, 0)
    _poner(ws, 37, 1, "Total pruebas grupo")
    _poner(ws, 37, 3, "mic MYCOBACTERIAS")
    _poner(ws, 37, 12, "22")
    _poner(ws, 37, 15, str(ordenes_hongos + 5))
    _poner(ws, 40, 16, "Página 2 de 2")
    _poner(ws, 41, 1, PIE)


def _hoja_plana(ws, pruebas_colesterol=3318) -> None:
    for c, t in enumerate(("ÁREA", "CUPS", "EXAMEN", "CANTIDAD PRUEBAS"), start=1):
        _poner(ws, 1, c, t)
    filas = [("QUIM QUIMICA", "903818 ", "903818 COLESTEROL TOTAL", pruebas_colesterol),
             ("QUIM QUIMICA", "9038172", "9038172 COLESTEROL DE BAJA DENSIDAD [LDL] AUTOMATIZADO CON PERFIL COMPLETO", 222),
             ("mic MYCOBACTERIAS", "9013051", "9013051 EXAMEN DIRECTO PARA HONGOS (KOH)1", 17),
             ("mic MYCOBACTERIAS", "9013052", "9013052 EXAMEN DIRECTO PARA HONGOS (KOH)2", 5)]
    for r, fila in enumerate(filas, start=2):
        for c, v in enumerate(fila, start=1):
            _poner(ws, r, c, v)


def test_octubre_totales_cuadran_y_paginas_no_cortan():
    (h,), _, _ = leer_libro(_libro(("Page 1", _hoja_octubre)), "oct.xlsx")
    assert h.periodo == (2026, 10) and h.usuario == "ECLAVIJO"
    por_cups = {f.cups: f for f in h.filas}
    assert set(por_cups) == {"903818", "9038172", "9013051", "9013052"}  # CUPS completo, variantes distintas
    assert por_cups["903818"].pruebas == 3318 and por_cups["903818"].precio_paciente == 1475000
    assert por_cups["9038172"].pruebas == 222  # nombre y valores en filas distintas
    assert por_cups["9013051"].area == "mic MYCOBACTERIAS"  # área tal cual viene
    assert h.pruebas == 3562
    assert h.descuadres == [] and h.totales_verificados == 2


def test_descuadre_con_total_pruebas_grupo():
    (h,), _, _ = leer_libro(_libro(("Page 1", lambda ws: _hoja_octubre(ws, total_quim="3600"))), "oct.xlsx")
    assert len(h.descuadres) == 1
    assert "QUIM QUIMICA" in h.descuadres[0] and "3.540" in h.descuadres[0] and "3.600" in h.descuadres[0]


def test_aviso_si_pruebas_y_ordenes_no_coinciden():
    (h,), _, _ = leer_libro(_libro(("Page 1", lambda ws: _hoja_octubre(ws, ordenes_hongos=30))), "oct.xlsx")
    assert h.descuadres == []
    assert any("no coinciden con las órdenes" in a and "9013051" in a for a in h.avisos)


def test_hoja_plana_junto_al_original_se_ignora_y_se_coteja():
    hojas, otras, ignoradas = leer_libro(_libro(("Page 1", _hoja_octubre), ("Hoja1", _hoja_plana)), "oct.xlsx")
    assert len(hojas) == 1 and hojas[0].formato == POR_AREA and hojas[0].pruebas == 3562  # no se suma
    assert otras == []
    assert ignoradas[0]["sheet"] == "Hoja1" and "coincide examen por examen" in ignoradas[0]["reason"]
    _, _, ignoradas = leer_libro(
        _libro(("Page 1", _hoja_octubre), ("Hoja1", lambda ws: _hoja_plana(ws, pruebas_colesterol=3000))), "oct.xlsx")
    assert "1 exámenes difieren" in ignoradas[0]["reason"] and "903818 (3318 vs 3000)" in ignoradas[0]["reason"]


def test_hoja_plana_sola_exige_mes():
    with pytest.raises(EnterpriseFormatError, match="indique el mes"):
        leer_libro(_libro(("Hoja1", _hoja_plana)), "plana.xlsx")
    (h,), _, _ = leer_libro(_libro(("Hoja1", _hoja_plana)), "plana.xlsx", (2026, 10))
    assert h.formato == PLANO and not h.con_ordenes_precio
    assert h.fecha_inicio == date(2026, 10, 1) and h.fecha_fin == date(2026, 10, 31)
    assert {f.cups for f in h.filas} == {"903818", "9038172", "9013051", "9013052"}  # '903818 ' sin espacio
    assert h.pruebas == 3562
