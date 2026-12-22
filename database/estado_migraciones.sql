-- =============================================================================
-- Estado de las migraciones: cuáles están aplicadas en esta base (solo lectura).
-- El proyecto no guarda un historial de migraciones; se revisa una marca de cada una
-- (una tabla, columna o regla que esa migración crea). Una base creada con schema.sql
-- debe salir con todas "aplicada".
--   psql -U vitalab -d vitalab_db -f database/estado_migraciones.sql
-- Al agregar una migración nueva, agregue aquí su marca.
-- =============================================================================
WITH marcas(n, archivo, aplicada) AS (VALUES
  ('001', '001_fefo_excluir_vencidos.sql',
     EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = current_schema()::regnamespace AND proname = 'consume_product_fefo' AND prosrc ILIKE '%expiry_date >= CURRENT_DATE%')),
  ('002', '002_overhead_category.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'overhead_costs' AND column_name = 'category')),
  ('003', '003_contracts_contact_profitability_view.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'contracts' AND column_name = 'contact_name')),
  ('004', '004_alerts_contracts_severity.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'alerts' AND column_name = 'contract_id')),
  ('005', '005_suppliers_purchase_orders_audit.sql', to_regclass('purchase_orders') IS NOT NULL),
  ('006', '006_lab_extensions.sql', to_regclass('kardex_entries') IS NOT NULL),
  ('007', '007_supplier_incident_details.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'supplier_incidents' AND column_name = 'corrective_action')),
  ('008', '008_skylab_incident_types.sql', to_regclass('incident_types') IS NOT NULL),
  ('009', '009_enterprise_import.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'lab_sections' AND column_name = 'enterprise_name')),
  ('010', '010_enterprise_portafolio.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'production_imports' AND column_name = 'voided_at')),
  ('011', '011_enterprise_hoja_plana.sql',
     EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('production_imports') AND pg_get_constraintdef(oid) LIKE '%PLANO%')),
  ('012', '012_conteo_fisico.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'physical_inventory_items' AND column_name = 'adjusted_by')),
  ('013', '013_audit_flujos.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'audit_log' AND column_name = 'event_type')),
  ('014', '014_bodega_solicitudes_temperaturas.sql', to_regclass('storage_temperature_logs') IS NOT NULL),
  ('015', '015_bodega_avisos_facturas.sql', to_regclass('supply_notices') IS NOT NULL),
  ('016', '016_respuestas_pilar.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'lab_sections' AND column_name = 'processed_in_lab')),
  ('017', '017_warehouse_kardex_draft.sql', to_regclass('warehouse_kardex_drafts') IS NOT NULL),
  ('018', '018_movimientos_detallados.sql',
     EXISTS (SELECT 1 FROM information_schema.view_column_usage WHERE view_schema = current_schema() AND view_name = 'vw_kardex' AND column_name = 'business_name')),
  ('019', '019_incident_evidence.sql', to_regclass('incident_evidence') IS NOT NULL),
  ('020', '020_purchase_order_item_presentation.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'purchase_order_items' AND column_name = 'presentation')),
  ('021', '021_purchase_order_item_tax_rate.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'purchase_order_items' AND column_name = 'item_tax_rate')),
  ('022', '022_supply_notice_pedido_aprobacion.sql',
     EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('supply_notices') AND pg_get_constraintdef(oid) LIKE '%pedido_aprobacion%')),
  ('023', '023_support_tickets.sql', to_regclass('support_tickets') IS NOT NULL),
  ('024', '024_support_messages.sql', to_regclass('support_messages') IS NOT NULL),
  ('025', '025_section_environment_logs.sql', to_regclass('section_environment_logs') IS NOT NULL),
  ('026', '026_section_environment_config.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'lab_sections' AND column_name = 'tracks_environment')),
  ('027', '027_kardex_draft_count_sync.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'warehouse_kardex_drafts' AND column_name = 'synced_count_at')),
  ('028', '028_visor_bodega_role.sql',
     EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'user_role'::regtype AND enumlabel = 'visor_bodega')),
  ('029', '029_support_priority.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'support_tickets' AND column_name = 'priority')),
  ('030', '030_section_inventory_mode.sql',
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'lab_sections' AND column_name = 'inventory_mode')),
  ('031', '031_supply_notices_factura_bacteriologo.sql',
     EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supply_notices_kind_check' AND pg_get_constraintdef(oid) ILIKE '%factura_bacteriologo%')),
  ('032', '032_fefo_for_update.sql',
     EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'consume_product_fefo' AND prosrc ILIKE '%for update%')),
  ('033', '033_site_orders.sql',
     EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'site_orders'))
)
SELECT n AS "N.º", archivo AS "Migración", CASE WHEN aplicada THEN 'aplicada' ELSE 'FALTA' END AS "Estado"
FROM marcas ORDER BY n;
