// A photo of a hand-drawn answer (F-36), made small enough to send: JPEG, at most
// 1600 px on the long edge (the platform downsizes to about 1.2 MP anyway).

export const PHOTO_LONG_EDGE = 1600
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024

/** Target size for an image of w × h: scaled down to `longEdge`, never up. */
export function fitSize(w: number, h: number, longEdge = PHOTO_LONG_EDGE): { w: number; h: number } {
  const scale = Math.min(1, longEdge / Math.max(w, h, 1))
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

export class PhotoError extends Error {}

export async function photoJpeg(file: Blob): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new PhotoError('That file is not an image.')
  if (file.size > PHOTO_MAX_BYTES) throw new PhotoError('That photo is too large (over 15 MB).')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new PhotoError('This photo format can’t be read here. Try a JPEG or PNG.')
  }
  const { w, h } = fitSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new PhotoError('The photo could not be prepared.'))), 'image/jpeg', 0.85))
}
