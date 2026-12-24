export function pdfFile(objects: string[]) {
  const size = objects.length + 1;
  let source = "%PDF-1.4\n";
  const offsets = objects.map((value, i) => {
    const position = source.length;
    source += (i + 1) + " 0 obj\n" + value + "\nendobj\n";
    return String(position).padStart(10, "0") + " 00000 n \n";
  });
  const offset = source.length;
  source += "xref\n0 " + size + "\n0000000000 65535 f \n" + offsets.join("") + "trailer\n<< /Size " + size + " /Root 1 0 R >>\nstartxref\n" + offset + "\n%%EOF\n";
  return { name: "private.pdf", mimeType: "application/pdf", buffer: Buffer.from(source, "latin1") };
}

// A local technical paper with mixed page sizes and both kinds of PDF
// destinations. The external link must never be followed by the reader.
export function paper(total = 32, extra?: Buffer) {
  const last = 8 + (total - 1) * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R /Dests << /end [" + last + " 0 R /Fit] >> >>",
    "<< /Type /Pages /Kids [" + Array.from({ length: total }, (_, i) => (8 + i * 2) + " 0 R").join(" ") + "] /Count " + total + " >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Outlines /First 5 0 R /Last 7 0 R /Count 3 >>",
    "<< /Title (Observation two) /Parent 4 0 R /Next 6 0 R /Dest [10 0 R /Fit] >>",
    "<< /Title (Archive) /Parent 4 0 R /Prev 5 0 R /Next 7 0 R /Dest /end >>",
    "<< /Title (External file) /Parent 4 0 R /Prev 6 0 R /A << /S /URI /URI (https://example.invalid/) >> >>",
  ];
  for (let i = 1; i <= total; i++) {
    const draw = "BT /F1 14 Tf 40 330 Td (Observation " + i + ") Tj 0 -28 Td (Star plates and atmospheric conditions) Tj ET";
    const size = i % 4 ? "480 600" : "640 420";
    const links = i === 1 ? " /Annots [" +
      "<< /Type /Annot /Subtype /Link /Rect [40 300 78 316] /Dest /end >> " +
      "<< /Type /Annot /Subtype /Link /Rect [85 300 110 316] /A << /S /URI /URI (https://example.invalid/) >> >> " +
      "<< /Type /Annot /Subtype /Link /Rect [120 300 145 316] /A << /S /JavaScript /JS (app.alert) >> >> " +
      "<< /Type /Annot /Subtype /Link /Rect [160 300 195 316] /Dest [10 0 R /XYZ 0 175 null] >>]" : "";
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + size + "]" + links + " /Resources << /Font << /F1 3 0 R >> >> /Contents " + (objects.length + 2) + " 0 R >>",
      "<< /Length " + draw.length + " >>\nstream\n" + draw + "\nendstream");
  }
  // An unreferenced stream separates page one from the cross-reference table.
  if (extra) objects.push(`<< /Length ${extra.length} >>\nstream\n${extra.toString("latin1")}\nendstream`);
  return pdfFile(objects);
}
