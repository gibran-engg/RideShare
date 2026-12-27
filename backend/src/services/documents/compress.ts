import sharp from "sharp";
import { AppError } from "../../shared/errors.ts";

export interface ImageSettings {
    /** The longest side, in pixels, that a stored photo keeps. */
    maxEdge: number;
    /** WebP quality, 1-100. Low numbers make small files. */
    quality: number;
}

export interface Compressed {
    bytes: Buffer;
    /** The extension the stored file gets, with its dot. */
    ext: ".webp" | ".pdf";
}

// A few phone-camera megapixels more than the biggest sensors, and a hard stop for decompression bombs.
const MAX_INPUT_PIXELS = 120e6;

/**
 * Makes the file small for storage. A photo is turned upright, scaled down so its longest side is `maxEdge`, stripped of
 * everything the camera wrote into it (the GPS position of the driver's home included) and saved as WebP, which is
 * far smaller than a JPEG of the same sharpness. A PDF is kept as it is: the ones we expect are text, already small.
 * Run the checks on the original first: compression throws away detail they may need.
 */
export async function compressForStorage(bytes: Buffer, mimetype: string, settings: ImageSettings): Promise<Compressed> {
    if (mimetype === "application/pdf") return { bytes, ext: ".pdf" };
    try {
        const out = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, sequentialRead: true })
            .rotate() // applies the camera's orientation; the metadata that said so is dropped below
            .resize({ width: settings.maxEdge, height: settings.maxEdge, fit: "inside", withoutEnlargement: true })
            .webp({ quality: settings.quality, effort: 5 })
            .toBuffer();
        return { bytes: out, ext: ".webp" };
    } catch {
        throw new AppError("VALIDATION_FAILED", "That photo could not be read. Try taking it again.");
    }
}
