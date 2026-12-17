import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier } from 'pdf-lib';

export type InkPoint = { x: number; y: number };
export type SignatureAnnotation = {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Convert PDF coordinates into the displayed top-right crop. */
function displayPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): InkPoint {
  const a = x / width;
  const b = y / height;
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: (b - 0.5) * 2, y: a * 4 };
    case 180:
      return { x: (0.5 - a) * 2, y: b * 4 };
    case 270:
      return { x: (0.5 - b) * 2, y: (1 - a) * 4 };
    default:
      return { x: (a - 0.5) * 2, y: (1 - b) * 4 };
  }
}

export async function signatureAnnotations(bytes: Uint8Array): Promise<SignatureAnnotation[]> {
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPage(0);
  const box = page.getCropBox();
  const annotations = page.node.Annots();
  const result: SignatureAnnotation[] = [];
  if (!annotations) {
    return result;
  }
  for (let index = 0; index < annotations.size(); index++) {
    const annotation = annotations.lookup(index);
    if (!(annotation instanceof PDFDict) || !annotation.has(PDFName.of('AP'))) {
      continue;
    }
    const rect = annotation.lookup(PDFName.of('Rect'));
    if (!(rect instanceof PDFArray) || rect.size() !== 4) {
      continue;
    }
    const values = rect.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN));
    if (values.some((v) => !Number.isFinite(v))) {
      continue;
    }
    const p = displayPoint(
      values[0] - box.x,
      values[1] - box.y,
      box.width,
      box.height,
      page.getRotation().angle,
    );
    const q = displayPoint(
      values[2] - box.x,
      values[3] - box.y,
      box.width,
      box.height,
      page.getRotation().angle,
    );
    const x = Math.min(p.x, q.x);
    const y = Math.min(p.y, q.y);
    const width = Math.abs(p.x - q.x);
    const height = Math.abs(p.y - q.y);
    if (x + width > 0 && x < 1 && y + height > 0 && y < 1 && width > 0 && height > 0) {
      result.push({ index, x, y, width, height });
    }
  }
  return result;
}

/** Copy selected annotation appearances and their metadata, leaving the source untouched. */
export async function signPdf(
  sourceBytes: Uint8Array,
  targetBytes: Uint8Array,
  selected: number[],
  offset: InkPoint,
): Promise<Uint8Array> {
  const source = await PDFDocument.load(sourceBytes);
  const target = await PDFDocument.load(targetBytes);
  const src = source.getPage(0);
  const dst = target.getPage(0);
  const sb = src.getCropBox();
  const db = dst.getCropBox();
  const rotation = ((src.getRotation().angle % 360) + 360) % 360;
  if (
    rotation !== ((dst.getRotation().angle % 360) + 360) % 360 ||
    Math.abs(sb.width - db.width) > 0.01 ||
    Math.abs(sb.height - db.height) > 0.01
  ) {
    throw new Error(
      'The source and target page must have the same size and rotation to copy annotations.',
    );
  }
  let dx = 0;
  let dy = 0;
  switch (rotation) {
    case 90:
      dx = offset.y * 0.25 * db.width;
      dy = offset.x * 0.5 * db.height;
      break;
    case 180:
      dx = -offset.x * 0.5 * db.width;
      dy = offset.y * 0.25 * db.height;
      break;
    case 270:
      dx = -offset.y * 0.25 * db.width;
      dy = -offset.x * 0.5 * db.height;
      break;
    default:
      dx = offset.x * 0.5 * db.width;
      dy = -offset.y * 0.25 * db.height;
  }
  dx += db.x - sb.x;
  dy += db.y - sb.y;
  const annotations = src.node.Annots();
  if (!annotations || !selected.length) {
    throw new Error('Select at least one annotation.');
  }
  for (const index of selected) {
    const original = annotations.lookup(index);
    if (!(original instanceof PDFDict) || !original.has(PDFName.of('AP'))) {
      throw new Error('Selected annotation is unavailable.');
    }
    // Page references must not pull the entire source document into the target.
    const clone = original.clone();
    clone.delete(PDFName.of('P'));
    const copy = PDFObjectCopier.for(source.context, target.context).copy(clone);
    const translate = (array: PDFArray) => {
      for (let i = 0; i < array.size(); i++) {
        const value = array.lookup(i);
        if (value instanceof PDFNumber) {
          array.set(i, PDFNumber.of(value.asNumber() + (i % 2 ? dy : dx)));
        }
      }
    };
    const rect = copy.lookup(PDFName.of('Rect'));
    if (!(rect instanceof PDFArray)) {
      throw new Error('Selected annotation has no valid rectangle.');
    }
    translate(rect);
    const ink = copy.lookup(PDFName.of('InkList'));
    if (ink instanceof PDFArray) {
      for (let i = 0; i < ink.size(); i++) {
        const stroke = ink.lookup(i);
        if (stroke instanceof PDFArray) {
          translate(stroke);
        }
      }
    }
    dst.node.addAnnot(target.context.register(copy));
  }
  return target.save();
}
