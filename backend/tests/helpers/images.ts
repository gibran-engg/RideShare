import sharp from "sharp";

/** A fake photo of a licence card: a coloured card with text, sensor-like noise, saved as a JPEG. For tests only. */
export async function fakeCardPhoto({
    width = 2400,
    height = 1600,
    blur = 0,
    orientation
}: { width?: number; height?: number; blur?: number; orientation?: number } = {}): Promise<Buffer> {
    const svg = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
            <rect x="${width * 0.05}" y="${height * 0.1}" width="${width * 0.9}" height="${height * 0.8}" rx="40" fill="#cfe3d4" stroke="#2d5a3d" stroke-width="8"/>
            <text x="${width * 0.1}" y="${height * 0.3}" font-family="Arial" font-size="${height * 0.07}" fill="#111">DRIVING LICENCE  MH-02 2020 0011111</text>
            <text x="${width * 0.1}" y="${height * 0.5}" font-family="Arial" font-size="${height * 0.05}" fill="#222">Name: ASHA K RIDER   Valid till: 15-03-2027</text>
            <text x="${width * 0.1}" y="${height * 0.7}" font-family="Arial" font-size="${height * 0.04}" fill="#333">Vehicle classes: MCWG, LMV  Issued by: RTO Mumbai West</text>
        </svg>`
    );
    const noise = await sharp({
        create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 12 } }
    })
        .png()
        .toBuffer();
    let image = sharp(noise).composite([{ input: svg, blend: "multiply" }]);
    if (blur) image = sharp(await image.png().toBuffer()).blur(blur);
    image = image.jpeg({ quality: 92 });
    if (orientation) image = image.withMetadata({ orientation });
    return image.toBuffer();
}
