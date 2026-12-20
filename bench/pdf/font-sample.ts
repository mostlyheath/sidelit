// A self-contained Type 1 sample for the parser. All strings are byte strings,
// so PDF stream lengths and xref offsets are independent of UTF-8 encoding.
export function fontSample() {
  const header = `%!PS-AdobeFont-1.0: Mark 1.0
9 dict begin
/FontName /Mark def
/FontType 1 def
/PaintType 0 def
/FontMatrix [0.001 0 0 0.001 0 0] readonly def
/FontBBox [0 0 500 600] readonly def
/Encoding StandardEncoding def
currentdict end
currentfile eexec
`;
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let program = `markdup /Private 8 dict dup begin
/RD {string currentfile exch readstring pop} bind def
/ND {noaccess def} bind def
/lenIV -1 def
/Subrs 0 array def
2 index /CharStrings 27 dict dup begin
/.notdef 5 RD ${String.fromCharCode(139, 248, 136, 13, 14)} ND
`;
  // Give each mark an outline using pairs of cubic curves.
  const curve = String.fromCharCode(149, 139, 139, 149, 149, 139, 8, 129, 139, 139, 149, 129, 139, 8);
  for (let i = 0; i < letters.length; i++) {
    const glyph = String.fromCharCode(139, 248, 136, 13, 189 + i, 139, 21) + curve.repeat(22) + String.fromCharCode(9, 14);
    program += `/${letters[i]} ${glyph.length} RD ${glyph} ND\n`;
  }
  program += "end end readonly put noaccess put dup /FontName get exch definefont pop mark currentfile closefile\n";
  // Standard Type 1 eexec encoding. The initial four bytes ("mark") are padding.
  let state = 55665;
  const body = Uint8Array.from(program, char => {
    const byte = char.charCodeAt(0) ^ (state >> 8);
    state = ((state + byte) * 52845 + 22719) & 65535;
    return byte;
  });
  const stream = (bytes: string, attrs = "") => `<< /Length ${bytes.length} ${attrs} >>\nstream\n${bytes}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 100] /Resources << /Font << /F 4 0 R >> >> /Contents 7 0 R >>",
    `<< /Type /Font /Subtype /Type1 /BaseFont /Mark /Encoding /StandardEncoding /FirstChar 65 /LastChar 90 /Widths [${"500 ".repeat(26)}] /FontDescriptor 5 0 R >>`,
    "<< /Type /FontDescriptor /FontName /Mark /Flags 32 /FontBBox [0 0 500 600] /Ascent 600 /Descent 0 /CapHeight 600 /ItalicAngle 0 /StemV 250 /FontFile 6 0 R >>",
    stream(header + String.fromCharCode(...body), `/Length1 ${header.length} /Length2 ${body.length} /Length3 0`),
    stream(`BT /F 12 Tf 10 10 Td (${letters}) Tj ET`),
  ];
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 8\n0000000000 65535 f \n";
  for (const [index, object] of objects.entries()) {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  pdf += `${xref}trailer\n<< /Root 1 0 R /Size 8 >>\nstartxref\n${pdf.length}\n%%EOF\n`;
  return Uint8Array.from(pdf, char => char.charCodeAt(0));
}
