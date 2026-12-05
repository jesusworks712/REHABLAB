import InvoicesCard from '@/components/orders/InvoicesCard';
import PageHeader from '@/components/ui/PageHeader';

/** Todas las facturas y remisiones que sube la bodega (con o sin pedido). */
export default function FacturasPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Facturas"
        description="La bodega sube la factura de lo que llegó con una nota; Elizabeth y coordinación la descargan desde aquí o desde el aviso. Las de un pedido también están en el pedido."
      />
      <InvoicesCard title="Facturas recibidas" />
    </div>
  );
}
