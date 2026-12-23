import sharp from 'sharp';

export const faceMaskInstruction = 'Locate editable facial skin in this one supplied base image for a face-only edit. Return JSON only: {"status":"located","outline":[[x,y],...],"protectedPolygons":[[[x,y],...],...]}. Coordinates are normalized 0..1 in the displayed image. Outline only the visible face skin and facial features; exclude scalp hair, bangs, hairline, ears, neck, accessories and background. Use protectedPolygons for hair strands or accessories crossing the facial area. Preserve occluding hair exactly. Do not guess an oval over hair. If the face is ambiguous, heavily occluded, too small, or a reliable skin outline cannot be located, return {"status":"unverified"}. Do not return an edited image.';
export const subjectMaskInstruction = 'Locate the full subject that must remain unchanged in the supplied base image. Return JSON only: {"status":"located","outline":[[x,y],...],"protectedPolygons":[[[x,y],...],...]}. Use normalized 0..1 coordinates on the displayed image. Outline the entire visible subject, including hair, limbs, clothes and accessories, except separately named parts the user explicitly wants to edit. Use protectedPolygons for disconnected visible parts of the same subject. Trace the silhouette conservatively and include fine edges. If the subject or its boundary with the requested edit is ambiguous, return {"status":"unverified"}. The request is provided only to identify the subject and editable parts.';

type Point = [number, number];
const polygon = (value: unknown): Point[] => {
  if (!Array.isArray(value) || value.length < 3 || value.length > 128 || value.some((point) => !Array.isArray(point) || point.length !== 2 || point.some((coordinate) => typeof coordinate !== 'number' || !Number.isFinite(coordinate) || coordinate < 0 || coordinate > 1))) throw new Error('FACE_MASK_UNVERIFIED');
  const points = value as Point[];
  const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const nextI = (i + 1) % points.length; const nextJ = (j + 1) % points.length;
    if (nextI === j || nextJ === i) continue;
    if (cross(points[i]!, points[nextI]!, points[j]!) * cross(points[i]!, points[nextI]!, points[nextJ]!) < 0
      && cross(points[j]!, points[nextJ]!, points[i]!) * cross(points[j]!, points[nextJ]!, points[nextI]!) < 0) throw new Error('FACE_MASK_UNVERIFIED');
  }
  return points;
};

/** Alpha 255 protects the source. Feathering stays outside every protected polygon. */
const createPolygonEditMask = async (source: Uint8Array, response: string, protectSubject: boolean): Promise<Uint8Array> => {
  let parsed: unknown;
  try { parsed = JSON.parse(response.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')); }
  catch { throw new Error('FACE_MASK_UNVERIFIED'); }
  if (!parsed || typeof parsed !== 'object' || !('status' in parsed) || parsed.status !== 'located' || !('outline' in parsed)) throw new Error('FACE_MASK_UNVERIFIED');
  const outline = polygon(parsed.outline);
  const area = Math.abs(outline.reduce((sum, point, index) => { const next = outline[(index + 1) % outline.length]!; return sum + point[0] * next[1] - next[0] * point[1]; }, 0)) / 2;
  if (area < 0.0005 || area > (protectSubject ? 0.98 : 0.6)) throw new Error('FACE_MASK_UNVERIFIED');
  const protectedValues = 'protectedPolygons' in parsed ? parsed.protectedPolygons : [];
  if (!Array.isArray(protectedValues) || protectedValues.length > 32) throw new Error('FACE_MASK_UNVERIFIED');
  const protectedPolygons = protectedValues.map(polygon);
  const { width, height, orientation } = await sharp(Buffer.from(source)).metadata();
  if (!width || !height || width * height > 64_000_000 || orientation && orientation !== 1) throw new Error('FACE_MASK_UNVERIFIED');
  const points = (values: Point[]) => values.map(([x, y]) => `${x * width},${y * height}`).join(' ');
  const background = protectSubject ? 'white' : 'black';
  const svg = `<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="${background}"/><polygon points="${points(outline)}" fill="${protectSubject ? 'black' : 'white'}"/>${protectedPolygons.map((value) => `<polygon points="${points(value)}" fill="black"/>`).join('')}</svg>`;
  const inside = await sharp(Buffer.from(svg)).removeAlpha().greyscale().raw().toBuffer();
  const softened = await sharp(inside, { raw: { width, height, channels: 1 } }).blur(Math.max(0.3, Math.min(width, height) * 0.002)).greyscale().raw().toBuffer();
  const pixels = Buffer.alloc(width * height * 4, 255);
  let editablePixels = 0;
  for (let index = 0; index < inside.length; index++) {
    const editable = protectSubject && inside[index]! < 255 ? 0 : Math.min(inside[index]!, softened[index]!);
    pixels[index * 4 + 3] = 255 - editable;
    if (editable > 127) editablePixels++;
  }
  if (editablePixels < 4 || editablePixels / (width * height) > (protectSubject ? 0.998 : 0.6)) throw new Error('FACE_MASK_UNVERIFIED');
  return new Uint8Array(await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer());
};

export const createFaceEditMask = (source: Uint8Array, response: string) => createPolygonEditMask(source, response, false);
export const createSubjectEditMask = (source: Uint8Array, response: string) => createPolygonEditMask(source, response, true);
