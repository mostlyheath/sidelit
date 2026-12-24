// A selectable heading, vector chart, distinct end marker and optional high-resolution scan.
// Write real offsets and stream lengths, so repair of a malformed xref isn't part of opening.
import { brotliCompressSync, deflateSync } from "node:zlib";

// Only this published paper may be used in the local research-paper benchmarks.
export const paperHash = "ef648cd2f3f571bf5eb5ca5b5cff42de793dc3ddea95a6b754436e70abc6dc1b";

export const fixtures = {
  brotli: { pages: 4, points: 48, brotli: true },
  brief: { pages: 4, points: 48 },
  atlas: { pages: 320, points: 1500 },
  opaque: { pages: 4, points: 48, mask: "opaque" },
  transparent: { pages: 4, points: 48, mask: "transparent" },
  plates: { pages: 12, points: 48, plate: true },
  scans: { pages: 8, points: 48, raster: true },
};

export function report({ pages, points, raster, plate, brotli, mask }) {
  const objects = [null, null, null];
  const add = value => objects.push(Buffer.from(value));
  const stream = (body, attrs = "") => add(Buffer.concat([
    Buffer.from(`<< ${attrs} /Length ${body.length} >>\nstream\n`), body, Buffer.from("\nendstream"),
  ]));
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (let p = 1; p <= pages; p++) {
    const commands = [`BT /F1 18 Tf 45 742 Td (Station log ${p}) Tj ET`];
    let image = "";
    if (mask) {
      // The odd dimensions exercise the final three bytes after packed reads.
      const width = p === 1 ? 1057 : 257, height = p === 1 ? 215 : 97;
      const rgb = Buffer.alloc(width * height * 3);
      for (let i = 0; i < width * height; i++) {
        rgb[3 * i] = i % width % 187;
        rgb[3 * i + 1] = Math.floor(i / width);
        rgb[3 * i + 2] = 70;
      }
      const partial = mask === "transparent";
      const maskWidth = partial && p === 4 ? 129 : width;
      const alpha = Buffer.alloc(maskWidth * height, 255);
      if (partial && p === 1) for (let i = 0; i < alpha.length; i++) alpha[i] = i % 256;
      if (partial && p === 2) alpha[alpha.length - 1] = 0;
      if (partial && p === 4) alpha.fill(64, 0, Math.floor(alpha.length / 2));
      const attrs = `/Type /XObject /Subtype /Image /Height ${height} /BitsPerComponent 8 /Filter /FlateDecode`;
      const smask = stream(deflateSync(alpha), `${attrs} /Width ${maskWidth} /ColorSpace /DeviceGray${partial && p === 3 ? " /Decode [1 0]" : ""}`);
      const id = stream(deflateSync(rgb), `${attrs} /Width ${width} /ColorSpace /DeviceRGB /SMask ${smask} 0 R`);
      image = `/XObject << /Chart ${id} 0 R >>`;
      commands.push("q 514 0 0 194 43 310 cm /Chart Do Q");
    } else if (plate) {
      // Deterministic sensor noise in a shaded plate, one referenced image per page.
      const width = 1024, height = 1024;
      const pixels = Buffer.alloc(width * height);
      let state = p;
      for (let i = 0; i < pixels.length; i++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        pixels[i] = (state >>> 25) + ((i % width) >>> 3);
      }
      const id = stream(deflateSync(pixels), `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`);
      image = `/XObject << /Plate ${id} 0 R >>`;
      commands.push("q 510 0 0 510 45 120 cm /Plate Do Q");
    } else if (raster) {
      const width = 2048, height = 3072;
      // Uncompressed grayscale to exercise local file transfer and image decoding separately.
      const data = Buffer.alloc(width * height, 249);
      for (let y = 80; y < height - 80; y += 36) {
        const end = 1200 + ((p * 37 + y) % 700);
        for (let x = 80; x < end; x += 18) {
          const start = y + (x + y) % 7;
          for (let row = start; row < start + 15; row++)
            data.fill((x + y) % 100, row * width + x, row * width + x + 11);
        }
      }
      const id = stream(data, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8`);
      image = `/XObject << /Scan ${id} 0 R >>`;
      commands.push("q 400 0 0 600 100 70 cm /Scan Do Q");
    } else {
      commands.push("BT /F1 10 Tf 45 642 Td 13 TL");
      for (let n = 0; n < 44; n++) {
        commands.push(`(Reading ${p}.${n}    The second sensor recorded ${(p * 171 + n * 37) % 1024} counts during the observation window.) Tj T*`);
      }
      commands.push("ET");
    }
    commands.push("0.1 0.48 0.38 rg 45 690 510 25 re f 1 1 1 rg");
    for (let i = 0; i < points; i++) {
      const y = Math.round(703 + 9 * Math.sin((i + p) * .12));
      commands.push(`${(46 + 505 * i / points).toFixed(2)} ${y} 1 1 re f`);
    }
    commands.push(`0 g BT /F1 12 Tf 45 36 Td (Record ${p} complete) Tj ET`);
    const contents = brotli
      ? stream(brotliCompressSync(commands.join("\n")), "/Filter /BrotliDecode")
      : stream(deflateSync(commands.join("\n")), "/Filter /FlateDecode");
    const id = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 780] /Resources << /Font << /F1 ${font} 0 R >> ${image} >> /Contents ${contents} 0 R >>`);
    kids.push(`${id} 0 R`);
  }
  objects[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>");
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`);
  objects[2] = Buffer.from("<< /Producer (Sidelit PDF benchmark) >>");
  const parts = [Buffer.from("%PDF-1.7\n%\xff\xff\xff\xff\n", "latin1")];
  let offset = parts[0].length;
  const table = ["0000000000 65535 f \n"];
  for (const [i, object] of objects.entries()) {
    table.push(String(offset).padStart(10, "0") + " 00000 n \n");
    const head = Buffer.from(`${i + 1} 0 obj\n`), end = Buffer.from("\nendobj\n");
    parts.push(head, object, end);
    offset += head.length + object.length + end.length;
  }
  parts.push(Buffer.from(`xref\n0 ${table.length}\n${table.join("")}trailer\n<< /Size ${table.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}
