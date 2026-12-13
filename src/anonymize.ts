import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, rgb } from 'pdf-lib';
import jsQR from 'jsqr';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Rasterize all pages: drawing a white rectangle over PDF content does not remove it. */
export async function anonymizePdf(
  bytes: Uint8Array,
): Promise<{ exam: Blob; key: Blob; pages: number[] }> {
  const loading = getDocument({ data: bytes.slice() });
  loading.onPassword = () => {
    void loading.destroy();
  };
  const output = await PDFDocument.create();
  const key = await PDFDocument.create();
  const marked: number[] = [];
  try {
    const source = await loading.promise;
    for (let number = 1; number <= source.numPages; number++) {
      const page = await source.getPage(number);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: 2400 / Math.max(original.width, original.height),
      });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        throw new Error('Could not render the PDF.');
      }
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const strip = context.getImageData(0, 0, canvas.width, Math.ceil(canvas.height * 0.2));
      const qr = jsQR(strip.data, strip.width, strip.height, { inversionAttempts: 'attemptBoth' });
      if (number === 1 && !qr) {
        throw new Error('No QR marker found on page 1. Check the scan and try again.');
      }
      if (qr) {
        const corners = Object.values(qr.location).filter(
          (value): value is { x: number; y: number } =>
            typeof value === 'object' && 'x' in value && 'y' in value,
        );
        const left = Math.min(...corners.map((point) => point.x));
        const right = Math.max(...corners.map((point) => point.x));
        const top = Math.min(...corners.map((point) => point.y));
        const bottom = Math.max(...corners.map((point) => point.y));
        const size = Math.max(right - left, bottom - top);
        // Template header starts about five QR widths to the right and extends to the page edge.
        const x = Math.floor(left + size * 5.0);
        const y = Math.max(0, Math.floor(top - size * 1.4));
        const endY = Math.ceil(bottom + size * 0.4);
        if (
          x < canvas.width * 0.4 ||
          x > canvas.width * 0.7 ||
          endY > canvas.height * 0.25 ||
          size < 10
        ) {
          throw new Error(`QR marker on page ${number} is outside the expected template position.`);
        }
        const width = canvas.width - x;
        const height = endY - y;
        const crop = document.createElement('canvas');
        crop.width = width;
        crop.height = height;
        crop.getContext('2d')!.drawImage(canvas, x, y, width, height, 0, 0, width, height);
        const id = `ID-${String(marked.length + 1).padStart(4, '0')}`;
        const keyPage = key.addPage([original.width, original.height * 0.3]);
        const cropImage = await key.embedPng(await (await canvasBlob(crop)).arrayBuffer());
        const cropWidth = (original.width * width) / canvas.width;
        const cropHeight = (original.height * height) / canvas.height;
        keyPage.drawText(`${id} (source page ${number})`, {
          x: 20,
          y: keyPage.getHeight() - 25,
          size: 12,
        });
        keyPage.drawImage(cropImage, {
          x: 20,
          y: keyPage.getHeight() - 40 - cropHeight,
          width: cropWidth,
          height: cropHeight,
        });
        context.fillStyle = 'white';
        context.fillRect(x, y, width, height);
        context.fillStyle = 'black';
        context.font = `${Math.max(20, Math.round(size * 0.25))}px sans-serif`;
        context.fillText(id, x + 12, y + Math.max(35, size * 0.4));
        marked.push(number);
        crop.width = 0;
        crop.height = 0;
      }
      const image = await output.embedPng(await (await canvasBlob(canvas)).arrayBuffer());
      const target = output.addPage([original.width, original.height]);
      target.drawImage(image, { x: 0, y: 0, width: original.width, height: original.height });
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
    return {
      exam: new Blob([(await output.save()) as Uint8Array<ArrayBuffer>], {
        type: 'application/pdf',
      }),
      key: new Blob([(await key.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
      pages: marked,
    };
  } finally {
    await loading.destroy();
  }
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not render the PDF.'))),
      'image/png',
    ),
  );
}
