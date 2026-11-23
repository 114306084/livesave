import "server-only";

import { createHash } from "node:crypto";
import sharp from "sharp";
import { maxImageBytes } from "@/contracts/imports";

const mimeByFormat = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const;

export type VerifiedScreenshot = {
  bytes: Buffer<ArrayBuffer>;
  byteSize: number;
  mimeType: (typeof mimeByFormat)[keyof typeof mimeByFormat];
  sha256: string;
};

export async function verifyScreenshot(file: Blob): Promise<VerifiedScreenshot | null> {
  if (file.size === 0 || file.size > maxImageBytes) return null;

  const bytes = Buffer.from(await file.arrayBuffer());
  const image = sharp(bytes, { failOn: "warning", limitInputPixels: 24_000_000 });
  try {
    const { format, pages, width, height } = await image.metadata();
    if (!format || !(format in mimeByFormat) || (pages ?? 1) > 1 || !width || !height) return null;
    // Metadata alone can succeed for a truncated file. A pixel decode rejects
    // corrupted containers while the decoder enforces the pixel budget.
    await image.stats();
    return {
      bytes,
      byteSize: file.size,
      mimeType: mimeByFormat[format as keyof typeof mimeByFormat],
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch {
    return null;
  }
}
