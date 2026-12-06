'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Download, ShieldCheck, ArrowLeft, Clock } from 'lucide-react';

interface DownloadLink {
  itemId: string;
  itemName: string;
  downloadUrl: string;
}

function isDownloadLink(value: unknown): value is DownloadLink {
  return (
    typeof value === 'object' &&
    value !== null &&
    'itemId' in value &&
    typeof value.itemId === 'string' &&
    'itemName' in value &&
    typeof value.itemName === 'string' &&
    'downloadUrl' in value &&
    typeof value.downloadUrl === 'string'
  );
}

function SuccessContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order_id');

  const [downloads, setDownloads] = useState<DownloadLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!orderId) return;

    let active = true;
    void Promise.resolve().then(async () => {
      try {
        const response = await fetch('/api/download-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId }),
        });
        const result: unknown = await response.json();

        if (
          !response.ok ||
          typeof result !== 'object' ||
          result === null ||
          !('success' in result) ||
          result.success !== true ||
          !('downloads' in result) ||
          !Array.isArray(result.downloads) ||
          result.downloads.length === 0 ||
          !result.downloads.every(isDownloadLink)
        ) {
          const message =
            typeof result === 'object' &&
            result !== null &&
            'error' in result &&
            typeof result.error === 'string'
              ? result.error
              : 'No se pudo verificar el pago.';
          throw new Error(message);
        }

        if (active) setDownloads(result.downloads);
      } catch (requestError: unknown) {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Ocurrió un problema al procesar la descarga.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [orderId]);

  const errorMessage = error ?? (!orderId ? 'No se proporcionó información válida del pedido.' : null);
  const paymentVerified = !loading && !errorMessage && downloads.length > 0;

  return (
    <div className="max-w-xl mx-auto my-16 p-8 bg-neutral-900 border border-neutral-800 rounded-3xl shadow-2xl text-center space-y-6">
      <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
        paymentVerified
          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
          : 'bg-neutral-700/40 text-neutral-400 border border-neutral-600/30'
      }`}>
        <CheckCircle2 className="w-8 h-8" />
      </div>

      <div className="space-y-2">
        <h1 className="text-2xl font-black text-white">
          {loading
            ? 'Verificando tu pago...'
            : paymentVerified
              ? '¡Pago Confirmado con Éxito!'
              : 'No se pudo verificar el pago'}
        </h1>
        <p className="text-xs text-neutral-400">
          {paymentVerified
            ? <>Gracias por confiar en Nu-Design. Tu orden <span className="text-red-500 font-mono">{orderId}</span> ha sido procesada.</>
            : 'Solo se muestran enlaces de descarga para pedidos confirmados por PayPal.'}
        </p>
      </div>

      {loading ? (
        <div className="py-8 text-neutral-400 text-sm animate-pulse">
          Verificando el pago y preparando tus descargas...
        </div>
      ) : errorMessage ? (
        <div role="alert" className="p-4 bg-red-500/10 border border-red-500/30 rounded-2xl text-red-400 text-xs">
          {errorMessage}
        </div>
      ) : (
        <div className="space-y-4 pt-4 border-t border-neutral-800">
          <div className="space-y-3">
            {downloads.map((item) => (
              <a
                key={item.itemId}
                href={item.downloadUrl}
                download
                className="w-full py-4 px-4 bg-red-600 hover:bg-red-500 text-white font-extrabold text-sm rounded-2xl shadow-lg shadow-red-950/50 flex items-center justify-center gap-2 transition"
              >
                <Download className="w-5 h-5 shrink-0" />
                <span>Descargar {item.itemName}</span>
              </a>
            ))}
          </div>

          <div className="flex items-center justify-center gap-4 text-[11px] text-neutral-500">
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-amber-500" /> Válidos por 24 Horas
            </span>
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Licencia Oficial
            </span>
          </div>
        </div>
      )}

      <div className="pt-6">
        <Link
          href="/tienda"
          className="inline-flex items-center gap-2 text-xs font-bold text-neutral-400 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4 text-red-500" />
          <span>Volver al Catálogo de la Tienda</span>
        </Link>
      </div>
    </div>
  );
}

export default function SuccessPage() {
  return (
    <div className="min-h-screen bg-[#040001] text-zinc-100 flex items-center justify-center px-4 font-sans">
      <Suspense fallback={<div className="text-neutral-500 text-sm">Cargando...</div>}>
        <SuccessContent />
      </Suspense>
    </div>
  );
}
