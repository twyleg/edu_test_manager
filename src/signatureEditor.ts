import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Excalidraw,
  convertToExcalidrawElements,
  exportToSvg,
  getCommonBounds,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { DataURL, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { FileId } from '@excalidraw/excalidraw/element/types';

/** Open a full-sized drawing workspace over the first exam's corner. */
export async function editSignature(crop: string): Promise<string | undefined> {
  const response = await fetch(crop);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    void response.blob().then((blob) => reader.readAsDataURL(blob), reject);
  });
  const host = document.createElement('div');
  host.className = 'signature-editor';
  host.innerHTML =
    '<div class="signature-editor-header"><div><strong>Date and signature</strong><p>Write on the exam corner, then apply the template.</p></div><div><button class="btn btn-outline-secondary" data-cancel>Cancel</button> <button class="btn btn-primary" data-apply>Apply template</button></div></div><div class="signature-editor-canvas"></div><p class="signature-editor-error" role="alert"></p>';
  document.body.append(host);
  const root = createRoot(host.querySelector('.signature-editor-canvas')!);
  const fileId = 'exam-corner' as FileId;
  const background = convertToExcalidrawElements([
    { type: 'image', x: 0, y: 0, width: 1000, height: 500, fileId, locked: true, status: 'saved' },
  ]);
  let api: ExcalidrawImperativeAPI | undefined;
  root.render(
    createElement(Excalidraw, {
      initialData: {
        elements: background,
        appState: {
          activeTool: { type: 'freedraw', customType: null, locked: true, lastActiveTool: null },
        },
        files: {
          [fileId]: {
            id: fileId,
            dataURL: data as DataURL,
            mimeType: 'image/png',
            created: Date.now(),
          },
        },
        scrollToContent: true,
      },
      excalidrawAPI: (value) => {
        api = value;
        value.setActiveTool({ type: 'freedraw' });
      },
      UIOptions: {
        canvasActions: {
          loadScene: false,
          saveToActiveFile: false,
          export: false,
          saveAsImage: false,
          toggleTheme: false,
        },
      },
    }),
  );
  return new Promise((resolve) => {
    const close = (result?: string) => {
      root.unmount();
      host.remove();
      resolve(result);
    };
    host.querySelector('[data-cancel]')!.addEventListener('click', () => close());
    host.querySelector('[data-apply]')!.addEventListener('click', () => {
      void (async () => {
        if (!api) {
          return;
        }
        const elements = api
          .getSceneElements()
          .filter((element) => element.id !== background[0].id);
        if (!elements.length) {
          throw new Error('Write the date and signature before applying the template.');
        }
        const svg = await exportToSvg({
          elements,
          files: api.getFiles(),
          appState: { exportBackground: false },
          exportPadding: 0,
        });
        const [minX, minY] = getCommonBounds(elements);
        svg.setAttribute('viewBox', `${-minX} ${-minY} 1000 500`);
        svg.setAttribute('width', '2000');
        svg.setAttribute('height', '1000');
        const url = URL.createObjectURL(
          new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
        );
        try {
          const image = new Image();
          await new Promise<void>((ok, fail) => {
            image.onload = () => ok();
            image.onerror = () => fail(new Error('Could not render the signature.'));
            image.src = url;
          });
          const canvas = document.createElement('canvas');
          canvas.width = 2000;
          canvas.height = 1000;
          canvas.getContext('2d')!.drawImage(image, 0, 0);
          close(canvas.toDataURL('image/png'));
        } finally {
          URL.revokeObjectURL(url);
        }
      })().catch((error: unknown) => {
        host.querySelector('.signature-editor-error')!.textContent =
          error instanceof Error ? error.message : String(error);
      });
    });
  });
}
