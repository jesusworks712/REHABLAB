# Validación Fase 2 — cálculo de pedidos contra el Excel de Pilar (octubre 2026)

Archivo: `datos_referencia/OCTUBRE 2026 STOCK DRA. LORENA.xlsx` (no se versiona).
Script reproducible: lee el Excel con `openpyxl` (valores y fórmulas), no toca la base de datos.
Fecha de corte del stock: 31/10/2026.

## 1. Hoja `CUBO NOVIEMBRE 2026` — qué contiene

| Aspecto | Hallazgo |
|---|---|
| Qué es | Detalle **orden por orden y prueba por prueba** exportado de Enterprise: una fila = una prueba de una orden |
| Período real | **Octubre 2026** (todas las órdenes empiezan por `202610…`), aunque la hoja diga "NOVIEMBRE" |
| Tamaño | 51.474 filas: 51.468 pruebas + 6 filas de totales al final (precio por grupo de cliente) |
| Órdenes / pacientes | 10.615 órdenes, 7.835 pacientes, 3 sedes (Santa Clara 91 %, Timbío, Piendamó), 14 clientes/tarifas (PGP Nueva EPS 96 %) |
| Columnas | Género, documento, **nombres y apellidos, historia, edad, fecha de nacimiento, municipio, CIE10 (diagnóstico)**, autorización, cliente, estado de la orden, número de orden, sede, tarifa, usuario que creó, código de prueba (CUPS), precio del servicio, estado de la muestra |
| Precio | Suma $628.050.561 (cuadra con sus filas de total: PGP 596,9 M + particulares 30,6 M + ASMET 0,48 M + cortesía 0,03 M) |
| Cruce con Enterprise "Por área" de octubre | Los 185 CUPS de Enterprise están en el CUBO; **184 de 185 coinciden exacto** en número de pruebas. Diferencia: 908890 (VPH) 379 en Enterprise vs 381 en el CUBO |
| Lo que el CUBO tiene de más | 209 códigos (3.735 pruebas) que no salen en el informe por área: códigos de 8–9 dígitos (familia `906834xx`, 57 códigos, 332 pruebas), y CUPS como 9071061 (1.587), 9031051 (118). No están en la hoja de estadística. Probablemente pruebas remitidas o subpruebas de un perfil: **pregunta para Pilar/Elizabeth** |
| Códigos de estado | Estado de la orden = 1 en todas. Estado de la muestra: 4 (51.220), 2 (237), 1 (6), 3 (5). **Significado desconocido**: no se usa para filtrar hasta confirmarlo |

**Datos sensibles.** El CUBO trae datos personales y clínicos de pacientes (Ley 1581 de 2012 y reserva de la historia clínica). Recomendación: RehabLab **no importa** columnas de pacientes; si se usa el CUBO, solo se toman CUPS, fecha/orden, sede, cliente, precio y estado. Para la estadística de pedidos basta el informe "Por área", que ya se importa y da los mismos números.

## 2. Validación de la sección 5

| # | Control | Resultado | Detalle |
|---|---|---|---|
| 5.1 | Reproducir la columna T (consumo total) | ✅ **162 de 167 grupos exactos**; 5 difieren por errores de fórmula en la hoja (tabla 3) | Cuando la columna A, S o T está combinada, T es **por grupo de CUPS** (un reactivo para varios exámenes): Σ promedios + 20 % + controles una sola vez |
| 5.2 | Ejemplo 902045 | ✅ Consumo **521,76**; 521,76 / 440 = 1,19 → **2 kits** | P = 1.924 (jun–oct), promedio 384,8, +20 % = 76,96, controles 60 |
| 5.3 | Valor del stock ≈ 113 M | ✅ **$113.365.842** en 67 lotes (igual a la tabla dinámica de la hoja) | La suma "bruta" de la columna P da $228,6 M porque incluye la fila 69 (= total) y una celda suelta de $1.849.760 (fila 2189, sin código ni proveedor) → **revisar** |
| 5.3b | Siemens ≈ 85 M | ✅ **$85.336.903** (SIEMENS + SIEMMENS) | LUCE + LUMIRA = $6.860.226; IHR $14.370.827; LABCARE $6.504.487; PUNTO MÉDICO $293.400 |
| 5.4 | Stock vs pedidos de noviembre por proveedor | ⚠️ Comparables solo como referencia (stock ≠ pedido) | Tabla 4. Los totales de cada hoja de pedido cuadran con la suma de sus líneas |
| 5.5 | Kits a comprar vs pedido real de Siemens | ⚠️ Depende de la regla de redondeo (tabla 5): la regla del prompt acierta 13 de 25; la que usa Pilar en la práctica, 21 de 25 | Decisión para Pilar |

## 3. Errores de fórmula en la hoja de Pilar (no se corrigen solos: se reportan)

| Filas | Reactivo / CUPS | T hoja | T correcto | Causa |
|---|---|---|---|---|
| 39–40 | 10995701 (906129, 906130) | 244,20 | 244,32 | `R39 = (151+32)*R2`: números escritos a mano en vez de Q39+Q40 |
| 43–45 | 10995668 (906264, 906243, 906244) | 85,40 | 85,68 | `R43 = Q44*R2`: el 20 % solo de una de las tres filas |
| 54–55 | 10995615 (906835, 906836) | 85,56 | 92,16 | `R54 = (Q54:Q55)*R2`: el rango toma solo una fila |
| 248 | 908890 VPH | 0 | 91,44 | Solo tiene octubre (381) y P/Q quedaron en 0 (¿examen nuevo excluido a propósito?) |
| 249 | "906260 CMV IgG" | 0 | — | La fila tiene 44.958, 49.347… por mes: son **totales del laboratorio**, no un examen. Pilar la anuló con P=0. No debe importarse como CUPS |

Otros hallazgos de la hoja:
- **110 de 245 CUPS no tienen reactivo** en la columna A (incluidos todos los de hematología y coprología). Saldrán en la lista "sin reactivo".
- **El código del reactivo pierde ceros**: en la estadística `6872` es número y en el stock es `06872`. El cruce debe comparar sin ceros a la izquierda y guardar siempre texto.
- Un "código" puede ser una **lista** (`10152/10154/10157/10155/10158`): son 5 reactivos del stock para un grupo.
- **10995585 aparece en 5 grupos con rendimientos 100 y 60** → "revisar" (regla 4.3).
- Sin rendimiento numérico: `11065553` (vacío), `11202488` (texto "50 PRUEBAS"), `3301`.
- 58 reactivos en la estadística; **22 tienen lotes en el stock** con código exacto, 2 más con el ajuste de ceros/lista, y **34 no tienen lotes** (stock 0, casi todos Siemens Atellica). Además hay 44 códigos del stock que no están en la estadística (insumos, controles, pruebas rápidas).
- **Semaforización = `VENCIMIENTO − HOY()`**: días para vencer contados desde el día en que se abre el archivo (cambia cada día). En RehabLab se calcula en vivo; no hay que importarla.
- Unidades del stock mezcladas: PRUEBAS, ML, UNIDAD/UNID/UNIDADES, FRASCO(S), CAJA(S). El saldo (col. R) está en la misma unidad que el rendimiento (col. N): kits = saldo ÷ rendimiento.
- Ningún lote del stock está vencido al 31/10/2026. Un lote (fila 8, 11097592 glucosa) tiene valor $11.594.680 vs saldo × valor por prueba $11.595.683 (diferencia de redondeo, $1.003).

## 4. Stock vs pedidos de noviembre (por proveedor)

| Proveedor | Valor en stock (oct.) | Total pedido noviembre | Líneas del pedido |
|---|---:|---:|---:|
| SIEMENS (SIEMMENS) | $85.336.903 | $101.263.675 | 33 |
| LUCE (LUMIRA) | $6.860.226 | $11.404.884 | 26 |
| IHR | $14.370.827 | $16.178.792 | 28 (9 con IVA 19 %) |
| LABCARE | $6.504.487 | $13.008.974 | 5 |
| PUNTO MÉDICO | $293.400 | — | — |
| **Total** | **$113.365.842** | **$141.856.325** | |

Los cuatro totales de pedido cuadran con la tabla "TOTAL PEDIDO PARA NOVIEMBRE" de la hoja de stock. Solo el pedido de Siemens trae el **código del reactivo**; LUCE trae nombres, IHR su código interno + referencia, LABCARE solo texto. Para cruzarlos con el cálculo hace falta el maestro de reactivos con el código de cada proveedor (Fase 2a).

## 5. Regla de redondeo: el punto que más cambia el pedido

Comparación con las 25 líneas de Siemens que tienen código y rendimiento:

| Regla | Coincide con Pilar | Cajas de diferencia (neto) |
|---|---:|---:|
| A. Prompt: `ceil(consumo/rend.) − stock` (redondea antes de restar el stock) | 13 / 25 | +13 |
| B. `ceil(consumo/rend. − stock)` (resta el stock fraccionado y redondea hacia arriba) | 15 / 25 | +11 |
| **C. Redondeo al entero más cercano de `consumo/rend. − stock`** | **21 / 25** | **+1** |
| D. Como B, con promedio de 3 meses | 18 / 25 | +7 |
| E. Como C, con promedio de 3 meses | 21 / 25 | −2 |

Las 4 diferencias que quedan con la regla C las explican las notas de Pilar: pruebas cargadas **en el equipo** que no están en la hoja de stock ("tiene 170 pruebas en el equipo"), cajas que se piden a otro proveedor ("2 cajas Siemens y 1 por Lumira"), o un criterio propio (pide 12 cuando faltan 13,8). Ejemplo: TSH (11208707) → faltan 2,84 cajas; Pilar pide 3; la regla del prompt daría 4.

**Promedio de 3 vs 5 meses:** el archivo de noviembre usa 5 meses (fórmula `P/5`). Con 3 meses (ago–oct) el consumo total baja de 38.665 a 38.511 pruebas y los kits necesarios de 170 a 167; cambia en 5 reactivos. No se decide: queda pendiente para Pilar.

## 6. Preguntas para Pilar (quedan como pendientes en el sistema)

1. ¿El promedio es de **3 o de 5 meses**? (hoy la hoja usa 5)
2. ¿El porcentaje de seguridad es **20 %** para todos los exámenes?
3. ¿Cuántos **meses de cobertura** quiere al recibir un pedido? (por ahora 1)
4. ¿Cuánto tarda en llegar cada proveedor?
5. **Semaforización** = días para vencer desde hoy (confirmado por la fórmula): ¿qué umbrales usa (rojo/amarillo/verde)?
6. ¿Los controles son fijos por grupo de reactivo? (la hoja usa 60, 24, 90, 120, 105… y se cuentan **una vez por reactivo**, no por CUPS)
7. ¿Quién aprueba los pedidos y hasta qué monto?
8. **Redondeo**: ¿redondea al entero más cercano (lo que hace hoy en la práctica) o siempre hacia arriba (más seguro, pero +11 a +13 cajas en Siemens)?
9. ¿Hay que descontar las **pruebas cargadas en el equipo**? Hoy no están en la hoja de stock; solo aparecen en sus notas.
10. Filas 39, 43 y 54 de la estadística tienen fórmulas con error (tabla 3): ¿se corrigen?
11. 110 CUPS sin reactivo asignado (hematología, coprología…): ¿qué reactivo usan o se excluyen del pedido?
12. 10995585 aparece con rendimiento 100 y 60: ¿cuál es el vigente?
13. CUBO: ¿qué significan los estados de muestra 1, 2, 3 y 4? ¿Qué son los códigos de 8–9 dígitos (906834xx) y 9071061?
14. Fila 2189 del stock ($1.849.760 sin código ni proveedor): ¿qué es?
