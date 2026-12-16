import InvoicesCard from '@/components/orders/InvoicesCard';
import PageHeader from '@/components/ui/PageHeader';

/** Todas las facturas y remisiones que sube la bodega (con o sin pedido). */
export default function FacturasPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Facturas recibidas"
        description="Facturas y remisiones que sube la bodega cuando llegan los pedidos. Se descargan desde aquí o desde el aviso."
      />
      <InvoicesCard title="Facturas recibidas" />
    </div>
  );
}
