-- Migración 028: rol visor_bodega
-- Solo ve Kardex de bodega (lectura + exportar) y Temperaturas (lectura + exportar).
-- Creado para Zully Idrobo Rivera, que necesita revisar esos dos módulos sin acceso operativo.

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'visor_bodega';
