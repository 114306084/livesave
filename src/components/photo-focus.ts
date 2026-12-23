const sampleWidth = 40;
const photoShare = 0.32;

export type Focus = { position: number; hasPhoto: boolean };

/**
 * Finds the part of a screenshot that looks most like a photo, so a small frame can show that instead of text.
 * Letters on a plain background leave few pixels that are neither near white nor near black.
 */
export function focusOf(pixels: ArrayLike<number>, width: number, height: number, frameHeight: number): Focus {
  const rows = Array.from({ length: height }, (_, row) => {
    let found = 0;
    for (let index = row * width * 4; index < (row + 1) * width * 4; index += 4) {
      const [low, , high] = [pixels[index], pixels[index + 1], pixels[index + 2]].sort((a, b) => a - b);
      if (high - low >= 24 || (high > 45 && high < 190)) found += 1;
    }
    return found / width;
  });
  const size = Math.min(height, Math.max(1, Math.round(frameHeight)));
  // The status bar and the buttons at the bottom of an app say nothing about the content.
  const first = Math.min(Math.round(height * 0.08), height - size);
  const last = Math.max(first, Math.round(height * 0.88) - size);
  let start = first;
  let best = -1;
  for (let row = first; row <= last; row += 1) {
    const share = rows.slice(row, row + size).reduce((sum, value) => sum + value, 0) / size;
    if (share > best + 0.001) { best = share; start = row; }
  }
  return { position: height > size ? start / (height - size) : 0.5, hasPhoto: best >= photoShare };
}

/** Returns null when the browser does not let the page read the image. */
export function focusOfImage(image: HTMLImageElement): Focus | null {
  const { naturalWidth, naturalHeight, clientWidth, clientHeight } = image;
  if (!naturalWidth || !clientWidth) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = sampleWidth;
    canvas.height = Math.max(1, Math.round(sampleWidth * naturalHeight / naturalWidth));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return focusOf(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, sampleWidth * clientHeight / clientWidth);
  } catch {
    return null;
  }
}
