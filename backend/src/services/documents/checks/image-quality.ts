import sharp from "sharp";
import type { Claims, DocumentChecker, Finding, Subject } from "../types.ts";

/** Below this many pixels on the short side, small print on a licence cannot be read. */
export const MIN_SHORT_EDGE = 600;
/** Sharpness score (variance of the Laplacian) under which a photo is probably out of focus. */
export const BLUR_THRESHOLD = 60;

/**
 * Sharpness: how much the brightness changes from pixel to pixel at edges (the variance of the Laplacian filter).
 * A soft photo changes gently and scores low. It is measured on the filtered pixels themselves: sharp's own stats()
 * look at the original image and ignore the filter.
 */
export async function sharpness(bytes: Buffer): Promise<number> {
    const { data } = await sharp(bytes, { limitInputPixels: 120e6 })
        .rotate()
        .resize({ width: 800, withoutEnlargement: true })
        .greyscale()
        // offset 128 keeps the negative filter responses (they would be cut to 0 otherwise)
        .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], scale: 1, offset: 128 })
        .raw()
        .toBuffer({ resolveWithObject: true });
    let sum = 0;
    let sumSquares = 0;
    for (const value of data) {
        const response = value - 128;
        sum += response;
        sumSquares += response * response;
    }
    const mean = sum / data.length;
    return sumSquares / data.length - mean * mean;
}

/** A photo too small or too blurry to read is the commonest reason an admin has to ask for a new one. */
export class ImageQualityChecker implements DocumentChecker {
    readonly name = "image-quality";

    async check(subject: Subject, _claims: Claims): Promise<Finding[]> {
        if (!subject.mimetype.startsWith("image/")) return [];
        const meta = await sharp(subject.bytes, { limitInputPixels: 120e6 }).metadata();
        const shortEdge = Math.min(meta.width ?? 0, meta.height ?? 0);
        const findings: Finding[] = [
            { level: "note", message: "This is a photo. Its text is not read automatically, so check the details by eye." }
        ];
        if (shortEdge < MIN_SHORT_EDGE) {
            findings.push({ level: "flag", message: `The photo is small (${meta.width}x${meta.height}); small print may be unreadable.` });
        } else if ((await sharpness(subject.bytes)) < BLUR_THRESHOLD) {
            findings.push({ level: "flag", message: "The photo looks blurry." });
        }
        return findings;
    }
}
