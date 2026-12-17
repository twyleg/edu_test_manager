import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { signaturePoint, signPdf } from '../src/signature';

describe('batch signatures', () => {
  it('maps the displayed corner to each PDF rotation', () => {
    expect(signaturePoint(0, 0, 600, 800, 0)).toEqual({ x: 300, y: 800 });
    expect(signaturePoint(0, 0, 600, 800, 90)).toEqual({ x: 0, y: 400 });
    expect(signaturePoint(0, 0, 600, 800, 180)).toEqual({ x: 300, y: 0 });
    expect(signaturePoint(0, 0, 600, 800, 270)).toEqual({ x: 600, y: 400 });
  });

  it('retains the pages and rotation when adding ink', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]).setRotation(degrees(90));
    pdf.addPage([600, 800]);
    const result = await PDFDocument.load(
      await signPdf(
        await pdf.save(),
        [
          [
            { x: 0.2, y: 0.3 },
            { x: 0.4, y: 0.5 },
          ],
        ],
        { x: 0.01, y: 0 },
      ),
    );
    expect(result.getPageCount()).toBe(2);
    expect(result.getPage(0).getRotation().angle).toBe(90);
  });
});
