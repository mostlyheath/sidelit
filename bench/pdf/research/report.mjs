// The same pages and object numbers, either with page dictionaries together
// at the front or with each one adjacent to its own page content.
import { deflateSync } from "node:zlib";

export function report(pages, grouped) {
  const kids = [];
  const headers = [], streams = [], interleaved = [];
  const plate = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < plate.length; i++) plate[i] = (i + (i >> 10) * 7) & 255;
  let next = 4;
  for (let page = 1; page <= pages; page++) {
    const id = next++;
    const contents = next++;
    const commands = [`BT /F1 18 Tf 45 742 Td (Research log ${page}) Tj ET`];
    let image = "";
    if (!(page % 24)) {
      const pic = next++;
      image = `/XObject << /Plate ${pic} 0 R >>`;
      const object = [pic, Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1024 /Height 1024 /BitsPerComponent 8 /ColorSpace /DeviceGray /Length ${plate.length} >>\nstream\n`),
        plate, Buffer.from("\nendstream"),
      ])];
      interleaved.push(object);
      streams.push(object);
      commands.push("q 510 0 0 510 45 120 cm /Plate Do Q");
    } else {
      commands.push("BT /F1 10 Tf 45 686 Td 13 TL");
      for (let i = 1; i <= 46; i++) commands.push(`(Observation ${page}.${i}    The instrument measured ${(page * 61 + i * 41) % 127} counts during exposure.) Tj T*`);
      commands.push("ET");
    }
    commands.push(`BT /F1 12 Tf 45 36 Td (Observation ${page} complete) Tj ET`);
    const body = deflateSync(commands.join("\n"));
    const stream = [contents, Buffer.concat([Buffer.from(`<< /Filter /FlateDecode /Length ${body.length} >>\nstream\n`), body, Buffer.from("\nendstream")])];
    const header = [id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 780] /Resources << /Font << /F1 3 0 R >> ${image} >> /Contents ${contents} 0 R >>`];
    kids.push(`${id} 0 R`);
    headers.push(header);
    streams.push(stream);
    interleaved.push(header, stream);
  }
  const parts = [Buffer.from("%PDF-1.7\n%\xff\xff\xff\xff\n", "latin1")];
  let offset = parts[0].length;
  const table = ["0000000000 65535 f \n"];
  for (const [id, value] of [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`],
    [3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    ...(grouped ? [...headers, ...streams] : interleaved),
  ]) {
    table[id] = String(offset).padStart(10, "0") + " 00000 n \n";
    const head = Buffer.from(`${id} 0 obj\n`), end = Buffer.from("\nendobj\n");
    parts.push(head, Buffer.from(value), end);
    offset += head.length + value.length + end.length;
  }
  parts.push(Buffer.from(`xref\n0 ${table.length}\n${table.join("")}trailer\n<< /Size ${table.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}
