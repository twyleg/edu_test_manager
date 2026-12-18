import { PDFDocument, rgb, degrees } from 'pdf-lib';

export type InkPoint = { x: number; y: number };
export type InkStroke = InkPoint[];

/** Map the displayed top-right quarter-height crop to PDF user coordinates. */
export function signaturePoint(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): InkPoint {
  const u = 0.5 + x * 0.5;
  const v = y * 0.25;
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: v * width, y: u * height };
    case 180:
      return { x: (1 - u) * width, y: v * height };
    case 270:
      return { x: (1 - v) * width, y: (1 - u) * height };
    default:
      return { x: u * width, y: (1 - v) * height };
  }
}

export async function signPdf(
  bytes: Uint8Array,
  strokes: InkStroke[] | string,
  offset: InkPoint,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPage(0);
  const box = page.getCropBox();
  const rotation = page.getRotation().angle;
  const point = (p: InkPoint) => {
    const result = signaturePoint(p.x + offset.x, p.y + offset.y, box.width, box.height, rotation);
    return { x: result.x + box.x, y: result.y + box.y };
  };
  if (typeof strokes === 'string') {
    const image = await pdf.embedPng(strokes);
    const origin = point({ x: 0, y: 1 });
    const quarterTurn = Math.abs(rotation % 180) === 90;
    page.drawImage(image, {
      ...origin,
      width: (quarterTurn ? box.height : box.width) * 0.5,
      height: (quarterTurn ? box.width : box.height) * 0.25,
      rotate: degrees(rotation),
    });
    return pdf.save();
  }
  const thickness = Math.min(box.width, box.height) * 0.0015;
  for (const stroke of strokes) {
    for (let i = 0; i < stroke.length; i++) {
      const start = point(stroke[Math.max(0, i - 1)]);
      const end = point(stroke[i]);
      if (i === 0) {
        page.drawCircle({ ...start, size: thickness / 2, color: rgb(0.08, 0.12, 0.18) });
      } else {
        page.drawLine({ start, end, thickness, color: rgb(0.08, 0.12, 0.18) });
      }
    }
  }
  return pdf.save();
}
