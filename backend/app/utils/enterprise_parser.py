"""
Lector de los informes de estadística que exporta Enterprise (.xlsx).

Se reconocen solos tres formatos:
- "Estadísticas por: Área": los exámenes vienen agrupados bajo una fila con el área
  ("QUIM QUIMICA"); el examen está en la columna 5 y pruebas/órdenes/precio en 12/15/18.
- "Estadísticas por: Laboratorio,Pruebas": sin áreas; cada examen se repite en un
  encabezado, una fila de datos (columna 8 y 15/18/21) y una fila "Subtotal".
- Hoja plana "ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS" (la conversión que se hacía a mano):
  no trae fechas, órdenes ni precio. Si el libro ya tiene el informe original de Enterprise,
  la hoja plana se ignora (sumarla duplicaría todo) y solo se usa para cotejar; si viene sola,
  el mes lo indica el usuario.

En vez de fijar columnas, se buscan los textos ("Fecha inicial:", "Pruebas", "Órdenes",
"Precio paciente") en el encabezado, para que un corrimiento de columnas no rompa la lectura.

Lo que se aprendió de los archivos reales del laboratorio (2026):
- El pie "Informe generado por: USUARIO, fecha" se repite en CADA página: no marca el final.
- Hay CUPS de 7 dígitos (9038172, 9038351): se toma el código completo, no 6 dígitos.
- Un mismo CUPS puede salir en dos áreas (Hepatitis B en Pruebas Especiales y en
  Pruebas Rápidas): se guarda una fila por CUPS y área.
- Un mismo CUPS puede repetirse en la misma área (cambio de página): se suma.
- Cada área cierra con "Total pruebas grupo | área | pruebas | órdenes | precio": la suma de
  sus exámenes debe cuadrar con ese total (es el mejor control de que la lectura está bien).
- Los números pueden venir como texto con puntos de miles ("1.475.000").
- Normalmente el nombre y los valores van en la misma fila, pero también se acepta el examen
  en una fila y sus valores en la siguiente.

Este módulo no toca la base de datos: devuelve las hojas leídas para que
`enterprise_service` las cruce con secciones y procedimientos.
"""

from __future__ import annotations

import calendar
import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime
from io import BytesIO
from typing import Any

from openpyxl import load_workbook

from app.utils.spreadsheet import MAX_BYTES, normalizar, numero

POR_AREA = "POR_AREA"
POR_LABORATORIO = "POR_LABORATORIO"
PLANO = "PLANO"
FORMATO_TXT = {POR_AREA: "Por área", POR_LABORATORIO: "Por laboratorio y pruebas", PLANO: "Hoja plana (sin órdenes ni precio)"}

# Código CUPS completo (6 o 7 dígitos: 903818, 9038172, 9013051…) seguido del nombre del examen.
# Nunca se corta por posición ni se usa el nombre como llave.
_CUPS = re.compile(r"^\s*(\d{6,7})\s+(\S.*?)\s*$")
_SOLO_CUPS = re.compile(r"^\s*(\d{6,7})\s*$")
_ENCABEZADO_PLANO = ("area", "cups", "examen", "cantidad pruebas")
_PIE = re.compile(r"informe generado por:?\s*([^,]+?)\s*,\s*(\d{1,2}/\d{1,2}/\d{4})", re.IGNORECASE)
_FILAS_ENCABEZADO = 15


class EnterpriseFormatError(ValueError):
    """El archivo no se puede leer como informe de Enterprise."""


@dataclass
class FilaExamen:
    cups: str
    nombre: str
    area: str | None  # texto del área tal como viene ("QUIM QUIMICA"); None en el formato por laboratorio
    pruebas: int
    ordenes: int
    precio_paciente: float


@dataclass
class HojaEnterprise:
    hoja: str
    formato: str
    fecha_inicio: date
    fecha_fin: date
    usuario: str | None
    filas: list[FilaExamen]
    avisos: list[str] = field(default_factory=list)
    # Áreas cuya suma no cuadra con su fila "Total pruebas grupo" (bloquean la importación sin confirmación)
    descuadres: list[str] = field(default_factory=list)
    totales_verificados: int = 0  # filas "Total pruebas grupo" que sí cuadraron
    # False en la hoja plana: órdenes y precio "no informados"
    con_ordenes_precio: bool = True

    @property
    def periodo(self) -> tuple[int, int]:
        return self.fecha_inicio.year, self.fecha_inicio.month

    @property
    def mes_completo(self) -> bool:
        ultimo = calendar.monthrange(self.fecha_inicio.year, self.fecha_inicio.month)[1]
        return self.fecha_inicio.day == 1 and self.fecha_fin.day == ultimo

    @property
    def pruebas(self) -> int:
        return sum(f.pruebas for f in self.filas)

    @property
    def ordenes(self) -> int:
        return sum(f.ordenes for f in self.filas)

    @property
    def precio_paciente(self) -> float:
        return sum(f.precio_paciente for f in self.filas)


def _celda(fila: list[Any], col: int) -> Any:
    """Columna en base 1, como en Excel."""
    return fila[col - 1] if 0 < col <= len(fila) else None


def _txt(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v)).strip() if isinstance(v, str) else ""


def detectar_formato(texto: Any) -> str | None:
    """POR_AREA, POR_LABORATORIO o None, a partir de la celda "Estadísticas por: …"."""
    n = normalizar(texto)
    if "estadisticas por" not in n:
        return None
    if "area" in n:
        return POR_AREA
    if "laboratorio" in n:
        return POR_LABORATORIO
    return None


def _es_plano(filas: list[list[Any]]) -> int | None:
    """Fila (base 1) del encabezado ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS, o None."""
    for r, fila in enumerate(filas[:5], start=1):
        textos = [normalizar(v) for v in fila if isinstance(v, str) and v.strip()]
        if all(any(t == e for t in textos) for e in _ENCABEZADO_PLANO):
            return r
    return None


def _a_fecha(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    m = re.match(r"^\s*(\d{1,2})/(\d{1,2})/(\d{4})\s*$", str(v or ""))
    if not m:
        return None
    try:
        return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None


def _valor_a_la_derecha(filas: list[list[Any]], etiqueta: str) -> Any:
    """Primer valor no vacío a la derecha de la celda que contiene `etiqueta` (encabezado)."""
    for fila in filas[:_FILAS_ENCABEZADO]:
        for i, v in enumerate(fila):
            if etiqueta in normalizar(v):
                for siguiente in fila[i + 1:]:
                    if siguiente not in (None, ""):
                        return siguiente
    return None


def _columnas(filas: list[list[Any]]) -> tuple[int, int, int, int]:
    """(fila del encabezado, col. pruebas, col. órdenes, col. precio) en base 1."""
    for r, fila in enumerate(filas[:_FILAS_ENCABEZADO], start=1):
        cols = {normalizar(v): c for c, v in enumerate(fila, start=1) if isinstance(v, str)}
        if "pruebas" in cols:
            return r, cols["pruebas"], cols.get("ordenes", 0), cols.get("precio paciente", 0)
    raise EnterpriseFormatError("no se encontró la columna «Pruebas» en el encabezado")


def _miles(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def _entero(v: Any) -> int | None:
    n = numero(v)
    if n is None or n < 0 or not float(n).is_integer():
        return None
    return int(n)


def _es_fila_de_area(fila: list[Any]) -> bool:
    """Fila con solo la primera celda escrita: el nombre del área ("QUIM QUIMICA")."""
    primera = _txt(_celda(fila, 1))
    if not primera or any(v not in (None, "") for v in fila[1:]):
        return False
    n = normalizar(primera)
    return not n.startswith(("total", "informe generado", "fecha", "estadisticas", "rehabilitar"))


def leer_hoja(nombre: str, filas: list[list[Any]]) -> HojaEnterprise | None:
    """Lee una hoja. None si no es un informe de Enterprise (otras hojas del libro)."""
    formato = None
    for fila in filas[:_FILAS_ENCABEZADO]:
        for v in fila[:3]:
            formato = formato or detectar_formato(v)
    if formato is None:
        return None

    inicio = _a_fecha(_valor_a_la_derecha(filas, "fecha inicial"))
    fin = _a_fecha(_valor_a_la_derecha(filas, "fecha final"))
    if not inicio or not fin:
        raise EnterpriseFormatError(f"la hoja «{nombre}» no tiene «Fecha inicial» y «Fecha final» válidas")
    if fin < inicio:
        raise EnterpriseFormatError(f"en la hoja «{nombre}» la fecha final es anterior a la inicial")
    if (inicio.year, inicio.month) != (fin.year, fin.month):
        raise EnterpriseFormatError(
            f"la hoja «{nombre}» cubre del {inicio:%d/%m/%Y} al {fin:%d/%m/%Y}: debe ser de un solo mes. "
            "Exporte un informe por mes desde Enterprise."
        )

    encabezado, c_pruebas, c_ordenes, c_precio = _columnas(filas)
    area: str | None = None
    usuario: str | None = None
    avisos: list[str] = []
    descuadres: list[str] = []
    verificados = 0
    acumulado: dict[tuple[str, str | None], FilaExamen] = {}
    # Suma leída por área (texto en mayúsculas) para cotejar con "Total pruebas grupo"
    suma_area: dict[str, list[int]] = {}
    areas_con_total: set[str] = set()
    pendiente: re.Match | None = None  # examen cuyo nombre vino en una fila y sus valores en la siguiente
    sin_cups: list[int] = []

    for r, fila in enumerate(filas[encabezado:], start=encabezado + 1):
        textos = " ".join(_txt(v) for v in fila if isinstance(v, str))
        n_textos = normalizar(textos)
        # Pie, "Página N de X" y encabezado de columnas se repiten en cada página: se saltan, no cortan
        pie = _PIE.search(textos)
        if pie:
            usuario = usuario or pie.group(1).strip()
            continue
        if re.search(r"\bpagina \d+ de \d+\b", n_textos) or n_textos.startswith("pruebas"):
            continue
        if n_textos.startswith("total pruebas grupo") and formato == POR_AREA:
            pendiente = None
            otros = [_txt(v) for v in fila[:c_pruebas - 1]
                     if isinstance(v, str) and _txt(v) and not normalizar(v).startswith("total")]
            area_total = otros[0] if otros else area
            if area_total:
                clave_a = area_total.upper()
                areas_con_total.add(clave_a)
                leido = suma_area.get(clave_a, [0, 0])
                esperado = [_entero(_celda(fila, c_pruebas)), _entero(_celda(fila, c_ordenes)) if c_ordenes else None]
                partes = []
                if esperado[0] is not None and esperado[0] != leido[0]:
                    partes.append(f"pruebas leídas {_miles(leido[0])} vs total del informe {_miles(esperado[0])}")
                if esperado[1] is not None and esperado[1] != leido[1]:
                    partes.append(f"órdenes leídas {_miles(leido[1])} vs total del informe {_miles(esperado[1])}")
                if esperado[0] is None:
                    pass  # total sin valores: no hay con qué cotejar
                elif partes:
                    descuadres.append(f"Área «{area_total}» (fila {r}): " + "; ".join(partes))
                else:
                    verificados += 1
            continue
        if "subtotal" in n_textos or "total pruebas" in n_textos:
            pendiente = None
            continue
        if formato == POR_AREA and _es_fila_de_area(fila):
            area = _txt(_celda(fila, 1))
            pendiente = None
            continue
        # El examen es el primer texto "CUPS NOMBRE" a la izquierda de la columna de pruebas
        examen = None
        for v in fila[:c_pruebas - 1]:
            m = _CUPS.match(_txt(v)) if isinstance(v, str) else None
            if m:
                examen = m
                break
        pruebas_v = _celda(fila, c_pruebas)
        if pruebas_v in (None, ""):
            if examen is not None:
                pendiente = examen  # los valores vienen en la fila siguiente
            continue
        if examen is None:
            examen, pendiente = pendiente, None
        else:
            pendiente = None
        if examen is None:
            if _entero(pruebas_v) is not None:
                sin_cups.append(r)
            continue
        pruebas = _entero(pruebas_v)
        if pruebas is None:
            avisos.append(f"Fila {r}: «{_txt(pruebas_v)}» no es un número de pruebas válido; se omitió")
            continue
        ordenes = _entero(_celda(fila, c_ordenes)) if c_ordenes else None
        precio = numero(_celda(fila, c_precio)) if c_precio else None
        cups, examen_nombre = examen.group(1), examen.group(2)
        clave = (cups, area if formato == POR_AREA else None)
        if formato == POR_AREA and area:
            s = suma_area.setdefault(area.upper(), [0, 0])
            s[0] += pruebas
            s[1] += ordenes or 0
        if clave in acumulado:
            previo = acumulado[clave]
            previo.pruebas += pruebas
            previo.ordenes += ordenes or 0
            previo.precio_paciente += precio or 0
        else:
            acumulado[clave] = FilaExamen(cups, examen_nombre, clave[1], pruebas, ordenes or 0, float(precio or 0))

    if sin_cups:
        avisos.append(f"{len(sin_cups)} filas con pruebas pero sin un CUPS reconocible se omitieron "
                      f"(filas {', '.join(map(str, sin_cups[:10]))}{'…' if len(sin_cups) > 10 else ''})")
    if formato == POR_AREA and any(k[1] is None for k in acumulado):
        avisos.append("Hay exámenes antes de la primera fila de área: quedan sin área")
    if formato == POR_AREA and areas_con_total:
        sin_total = sorted(a for a in suma_area if a not in areas_con_total)
        if sin_total:
            avisos.append(f"Áreas sin fila «Total pruebas grupo» para verificar: {', '.join(sin_total)}")
    if c_ordenes:
        distintos = [f for f in acumulado.values() if f.ordenes != f.pruebas]
        if distintos:
            ej = ", ".join(f"{f.cups} ({f.pruebas} pruebas / {f.ordenes} órdenes)" for f in distintos[:3])
            avisos.append(f"En {len(distintos)} exámenes las pruebas no coinciden con las órdenes (p. ej. {ej}). "
                          "Es posible (varias pruebas por orden), pero revíselo.")
    return HojaEnterprise(nombre, formato, inicio, fin, usuario, list(acumulado.values()), avisos,
                          descuadres, verificados)


def leer_hoja_plana(nombre: str, filas: list[list[Any]], encabezado: int, periodo: tuple[int, int]) -> HojaEnterprise:
    """Hoja ÁREA | CUPS | EXAMEN | CANTIDAD PRUEBAS. Sin fechas: el período lo da quien la sube."""
    cols = {normalizar(v): c for c, v in enumerate(filas[encabezado - 1], start=1) if isinstance(v, str)}
    c_area, c_cups, c_examen, c_pruebas = (cols[e] for e in _ENCABEZADO_PLANO)
    avisos: list[str] = []
    acumulado: dict[tuple[str, str | None], FilaExamen] = {}
    for r, fila in enumerate(filas[encabezado:], start=encabezado + 1):
        area = _txt(_celda(fila, c_area)) or None
        cups_v = _celda(fila, c_cups)
        examen_v = _txt(_celda(fila, c_examen))
        pruebas_v = _celda(fila, c_pruebas)
        if all(v in (None, "") for v in (cups_v, examen_v, pruebas_v)):
            continue
        cups_txt = str(cups_v).strip() if cups_v is not None else ""  # viene como '903818 '
        m_examen = _CUPS.match(examen_v)
        m_cups = _SOLO_CUPS.match(cups_txt)
        cups = m_cups.group(1) if m_cups else (m_examen.group(1) if m_examen else None)
        if cups is None:
            avisos.append(f"Fila {r}: no tiene un CUPS válido; se omitió")
            continue
        examen_nombre = m_examen.group(2) if m_examen and m_examen.group(1) == cups else (examen_v or cups)
        pruebas = _entero(pruebas_v)
        if pruebas is None:
            avisos.append(f"Fila {r}: «{pruebas_v}» no es un número de pruebas válido; se omitió")
            continue
        clave = (cups, area)
        if clave in acumulado:
            acumulado[clave].pruebas += pruebas
        else:
            acumulado[clave] = FilaExamen(cups, examen_nombre, area, pruebas, 0, 0.0)
    y, m = periodo
    inicio, fin = date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])
    avisos.append("Hoja plana: órdenes y precio paciente no informados")
    return HojaEnterprise(nombre, PLANO, inicio, fin, None, list(acumulado.values()), avisos, con_ordenes_precio=False)


def leer_libro(
    content: bytes, filename: str, periodo_plano: tuple[int, int] | None = None,
) -> tuple[list[HojaEnterprise], list[str], list[dict]]:
    """(hojas leídas, hojas que no son de Enterprise, hojas planas ignoradas con su motivo).

    Un libro produce UNA importación por mes: si trae el informe original de Enterprise, las
    hojas planas no se suman (se duplicaría todo); solo se cotejan contra él y se informan.
    Si solo trae hojas planas, `periodo_plano` (año, mes) es obligatorio.
    """
    if not (filename or "").lower().endswith(".xlsx"):
        raise EnterpriseFormatError("el archivo debe ser .xlsx, tal como lo descarga Enterprise")
    if len(content) > MAX_BYTES:
        raise EnterpriseFormatError(f"el archivo pesa más de {MAX_BYTES // (1024 * 1024)} MB")
    try:
        wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:  # zip dañado, no es Excel, etc.
        raise EnterpriseFormatError("no se pudo abrir el archivo como Excel (.xlsx)") from exc
    hojas: list[HojaEnterprise] = []
    otras: list[str] = []
    planas: list[tuple[str, list[list[Any]], int]] = []
    try:
        for ws in wb.worksheets:
            filas = [list(f) for f in ws.iter_rows(values_only=True)]
            hoja = leer_hoja(ws.title, filas)
            if hoja is not None:
                hojas.append(hoja)
            elif (enc := _es_plano(filas)) is not None:
                planas.append((ws.title, filas, enc))
            else:
                otras.append(ws.title)
    finally:
        wb.close()

    ignoradas: list[dict] = []
    if hojas:
        for nombre, filas, enc in planas:
            ignoradas.append({"sheet": nombre, "reason": _cotejar_plana(nombre, filas, enc, hojas)})
    elif planas:
        if periodo_plano is None:
            raise EnterpriseFormatError(
                f"la hoja «{planas[0][0]}» es una hoja plana (ÁREA, CUPS, EXAMEN, CANTIDAD PRUEBAS) y no trae fechas: "
                "indique el mes al que corresponde y vuelva a cargarla"
            )
        hojas = [leer_hoja_plana(n, f, e, periodo_plano) for n, f, e in planas]
    if not hojas:
        raise EnterpriseFormatError(
            "ninguna hoja tiene el encabezado «Estadísticas por: Área» ni «Estadísticas por: Laboratorio,Pruebas» "
            "de Enterprise, ni las columnas ÁREA, CUPS, EXAMEN, CANTIDAD PRUEBAS de la hoja plana"
        )
    return hojas, otras, ignoradas


def _cotejar_plana(nombre: str, filas: list[list[Any]], encabezado: int, hojas: list[HojaEnterprise]) -> str:
    """Motivo de ignorar la hoja plana, con el resultado de compararla con el informe original."""
    meses = sorted({h.periodo for h in hojas})
    plana = leer_hoja_plana(nombre, filas, encabezado, meses[0])
    motivo = "El libro ya trae el informe original de Enterprise; sumar la hoja plana duplicaría las pruebas."
    if len(meses) > 1:
        return motivo
    original: dict[tuple[str, str], int] = defaultdict(int)
    for h in hojas:
        for f in h.filas:
            original[(f.cups, (f.area or "").upper())] += f.pruebas
    copia: dict[tuple[str, str], int] = defaultdict(int)
    for f in plana.filas:
        copia[(f.cups, (f.area or "").upper())] += f.pruebas
    difs = [k for k in set(original) | set(copia) if original.get(k, 0) != copia.get(k, 0)]
    if not difs:
        miles = f"{plana.pruebas:,}".replace(",", ".")
        return motivo + f" Se cotejó: coincide examen por examen ({len(copia)} exámenes, {miles} pruebas)."
    ej = ", ".join(f"{c} ({original.get((c, a), 0)} vs {copia.get((c, a), 0)})" for c, a in sorted(difs)[:5])
    return motivo + f" Se cotejó: {len(difs)} exámenes difieren del original (p. ej. {ej}); vale el original."
