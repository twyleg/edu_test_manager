import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib';
import { signatureAnnotations, signPdf } from '../src/signature';

async function example(rotation = 0) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  page.setRotation(degrees(rotation));
  const appearance = pdf.context.formXObject([], { BBox: [0, 0, 50, 20] });
  const annotation = pdf.context.obj({
    Type: 'Annot',
    Subtype: 'Ink',
    Rect: [400, 700, 450, 720],
    InkList: [[400, 700, 450, 720]],
    AP: { N: pdf.context.register(appearance) },
  });
  page.node.addAnnot(pdf.context.register(annotation));
  return pdf.save();
}

describe('batch signatures', () => {
  it('finds annotations in the visible corner and copies their appearance and coordinates', async () => {
    const source = await example();
    expect(await signatureAnnotations(source)).toHaveLength(1);
    const target = await PDFDocument.create();
    target.addPage([600, 800]);
    target.addPage([600, 800]);
    const result = await PDFDocument.load(
      await signPdf(source, await target.save(), [0], { x: 0.1, y: 0.1 }),
    );
    expect(result.getPageCount()).toBe(2);
    const annotation = result.getPage(0).node.Annots()!.lookup(0) as PDFDict;
    const rect = annotation.lookup(PDFName.of('Rect')) as PDFArray;
    expect(rect.asArray().map((n) => (n as PDFNumber).asNumber())).toEqual([430, 680, 480, 700]);
    expect(annotation.has(PDFName.of('AP'))).toBe(true);
    expect((await PDFDocument.load(source)).getPage(0).node.Annots()!.size()).toBe(1);
  });
  it('rejects incompatible target rotation', async () => {
    await expect(signPdf(await example(), await example(90), [0], { x: 0, y: 0 })).rejects.toThrow(
      'same size and rotation',
    );
  });
});
