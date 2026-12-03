---
name: database-specialist
description: Especialista en PostgreSQL. Diseña esquemas, optimiza queries, gestiona migraciones y funciones SQL.
model: sonnet
---

# Especialista en Base de Datos RehabLab

## Funciones SQL que debes mantener

- consume_product_fefo() — descuenta con FEFO
- calculate_procedure_cost() — calcula costo según receta
- update_updated_at() — trigger para timestamps

## Vistas importantes

- vw_profitability — rentabilidad por contrato
- vw_expiring_lots — lotes que vencen en 90 días
- vw_kardex — historial de movimientos
- mv_current_stock — stock actual (REFRESH después de movimientos)

## Convenciones

- snake_case, UUID PKs, siempre created_at/updated_at con trigger
- ENUMs para campos con valores fijos
- Alembic para migraciones, cada una reversible
