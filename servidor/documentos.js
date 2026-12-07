"use strict";
/** Documentos imprimibles: FUR-C, carnet, constancias y certificado de habilidad. */
const fs = require("fs");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const { MESES, fdate, fechaLarga, parseDateParts, todayIso } = require("./util");

const MM = 72 / 25.4;
const NAVY = "#1f2a5a";
const RED = "#b3282d";
const GREY = "#666666";

function fit(doc, text, font, size, maxW) {
  let s = text === null || text === undefined ? "" : String(text);
  doc.font(font).fontSize(size);
  while (s.length && doc.widthOfString(s) > maxW) {
    s = s.slice(0, -1);
  }
  return s;
}

function nombreCol(c) {
  return `${c.ap_paterno} ${c.ap_materno}, ${c.nombres}`;
}

function pdfToBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (ch) => chunks.push(ch));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

function drawRichParagraph(doc, segments, x, y, width, opts = {}) {
  doc.font(opts.font || "Helvetica").fontSize(opts.size || 11).fillColor(opts.color || "#000000");
  const lastIdx = segments.length - 1;
  segments.forEach((seg, idx) => {
    const isLast = idx === lastIdx;
    const f = seg.bold ? (opts.boldFont || "Helvetica-Bold") : (opts.font || "Helvetica");
    doc.font(f);
    if (idx === 0) {
      doc.text(seg.text, x, y, {
        width,
        align: opts.align || "justify",
        lineGap: opts.lineGap ?? 3,
        continued: !isLast,
      });
    } else {
      doc.text(seg.text, {
        width,
        align: opts.align || "justify",
        lineGap: opts.lineGap ?? 3,
        continued: !isLast,
      });
    }
  });
}

// ------------------------------------------------------------------ FUR-C
async function furC(c, familiares, inst, fotoPath = null) {
  const doc = new PDFDocument({ size: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  const done = pdfToBuffer(doc);

  const W = doc.page.width;
  const x0 = 15 * MM;
  const width = 180 * MM;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(13)
    .text("FORMULARIO ÚNICO DE REGISTRO DE COLEGIACIÓN", x0, 14 * MM, { lineBreak: false });
  doc.fillColor(GREY).font("Helvetica").fontSize(8.5)
    .text(`FUR-C · ${inst.INSTITUCION} · ${inst.SEDE_INSTITUCION}`, x0, 20.5 * MM, { lineBreak: false })
    .text(`Ficha emitida el ${fdate(todayIso())}`, x0, 24.5 * MM, { lineBreak: false });

  // Foto
  const fx = W - 15 * MM - 28 * MM;
  const fy = 6 * MM;
  const fw = 28 * MM;
  const fh = 34 * MM;
  doc.strokeColor("#888888").lineWidth(0.7).rect(fx, fy, fw, fh).stroke();
  if (fotoPath && fs.existsSync(fotoPath)) {
    try {
      doc.image(fotoPath, fx + 1, fy + 1, { fit: [fw - 2, fh - 2], align: "center", valign: "center" });
    } catch (_) {}
  } else {
    doc.fillColor(GREY).font("Helvetica").fontSize(7)
      .text("FOTO", fx, fy + fh / 2 - 3, { width: fw, align: "center", lineBreak: false });
  }

  let y = 46 * MM;

  function section(title) {
    doc.fillColor(NAVY).rect(x0, y, width, 5 * MM).fill();
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5)
      .text(title, x0, y + 1.3 * MM, { width, align: "center", lineBreak: false });
    y += 5 * MM;
  }

  function row(items, h = 10 * MM) {
    const total = items.reduce((acc, it) => acc + it[2], 0);
    let x = x0;
    for (const [label, value, wt] of items) {
      const w = (width * wt) / total;
      doc.fillColor("#ffffff").strokeColor("#999999").lineWidth(0.5)
        .rect(x, y, w, h).fillAndStroke();
      doc.fillColor(GREY).font("Helvetica").fontSize(6.3)
        .text(label.toUpperCase(), x + 1.5 * MM, y + 1.2 * MM, { width: w - 3 * MM, lineBreak: false });
      const fitted = fit(doc, value, "Helvetica-Bold", 8.5, w - 3 * MM);
      doc.fillColor("#000000").font("Helvetica-Bold").fontSize(8.5)
        .text(fitted, x + 1.5 * MM, y + h - 4.8 * MM, { lineBreak: false });
      x += w;
    }
    y += h;
  }

  section("DATOS DEL PROCEDIMIENTO DE COLEGIACIÓN");
  row([
    ["Tipo de miembro", c.tipo_miembro, 2],
    ["Consejo departamental", "MOQUEGUA", 2],
    ["Sede", c.sede || "", 2],
    ["N° de registro CIP", c.reg_cip || "EN TRÁMITE", 2],
  ]);

  section("DATOS GENERALES DE LA PERSONA");
  row([
    ["Primer apellido", c.ap_paterno, 2],
    ["Segundo apellido", c.ap_materno, 2],
    ["Apellido de casada", c.ap_casada, 2],
    ["Nombres", c.nombres, 3],
  ]);
  row([
    ["DNI", c.dni, 2],
    ["RUC", c.ruc, 2],
    ["Nacionalidad", c.nacionalidad, 2],
    ["Estado civil", c.estado_civil, 2],
    ["Género", c.sexo === "M" ? "MASCULINO" : "FEMENINO", 2],
  ]);
  row([
    ["Fecha de nacimiento", fdate(c.fecha_nacimiento), 2],
    ["Lugar de nacimiento", c.lugar_nacimiento, 5],
  ]);
  row([
    ["Teléfono fijo", c.telefono_fijo, 2],
    ["Celular", c.celular, 2],
    ["Correo electrónico", c.correo, 4],
  ]);

  section("DATOS DE LA DIRECCIÓN DE SU RESIDENCIA");
  row([["Dirección", c.direccion, 5], ["Distrito", c.distrito, 2]]);
  row([["Provincia", c.provincia, 3], ["Departamento", c.departamento, 3]]);

  section("DATOS ACADÉMICOS DE LA PERSONA");
  row([
    ["Institución que otorgó el título", c.universidad || "", 5],
    ["N° de resolución", c.nro_resolucion, 2],
  ]);
  row([
    ["Fecha de egreso", fdate(c.fecha_egreso), 2],
    ["Fecha del título", fdate(c.fecha_titulo), 2],
    ["Forma de obtención", c.forma_titulo, 2],
    ["Fecha de incorporación", fdate(c.fecha_incorporacion), 2],
  ]);
  row([["Informe / monografía / tesis", c.trabajo_titulo, 1]]);
  row([["Capítulo", c.capitulo || "", 1], ["Especialidad", c.especialidad || "", 1]]);

  if (familiares && familiares.length) {
    section("CÓNYUGE, HIJOS Y BENEFICIARIOS");
    for (const f of familiares.slice(0, 8)) {
      const ben = f.es_beneficiario ? `  · Beneficiario ${f.porcentaje}%` : "";
      row([
        ["Parentesco", f.parentesco, 1.4],
        ["Nombre", f.nombre + ben, 4],
        ["Nacimiento", fdate(f.fecha_nacimiento), 1.5],
      ], 8 * MM);
    }
  }

  y += 6 * MM;
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(8)
    .text("DECLARACIÓN JURADA", x0, y, { lineBreak: false });
  y += 4 * MM;
  const dj =
    "El firmante declara bajo juramento que la información consignada en la presente declaración y anexos es " +
    "verdadera, sujeta al principio de veracidad y fiscalización posterior establecida en la Ley N° 27444, " +
    "Ley del Procedimiento Administrativo General, y a las sanciones previstas en los artículos pertinentes " +
    "del Código Penal.";
  doc.font("Helvetica").fontSize(7.5).text(dj, x0, y, { width, align: "justify", lineGap: 1.5 });
  y = doc.y + 18 * MM;

  doc.strokeColor("#000000").lineWidth(0.7);
  doc.moveTo(x0 + 15 * MM, y).lineTo(x0 + 75 * MM, y).stroke();
  doc.moveTo(x0 + 105 * MM, y).lineTo(x0 + 165 * MM, y).stroke();
  doc.font("Helvetica").fontSize(7.5);
  doc.text("Firma del colegiado", x0 + 15 * MM, y + 1.5 * MM, { width: 60 * MM, align: "center", lineBreak: false });
  doc.text("Huella digital / Sello de recepción", x0 + 105 * MM, y + 1.5 * MM, { width: 60 * MM, align: "center", lineBreak: false });

  doc.end();
  return done;
}

// ------------------------------------------------------------------ Carnet
async function carnet(c, inst, fotoPath = null) {
  const W = 85.6 * MM;
  const H = 54 * MM;
  const doc = new PDFDocument({ size: [W, H], margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  const done = pdfToBuffer(doc);

  doc.fillColor("#ffffff").rect(0, 0, W, H).fill();
  doc.fillColor(RED).rect(0, 0, W, 11 * MM).fill();
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(9.5)
    .text("COLEGIO DE INGENIEROS DEL PERÚ", 0, 2.2 * MM, { width: W, align: "center", lineBreak: false });
  doc.font("Helvetica").fontSize(6.5)
    .text(inst.SEDE_INSTITUCION.toUpperCase(), 0, 6.6 * MM, { width: W, align: "center", lineBreak: false });

  const fx = 4 * MM;
  const fy = 18 * MM;
  const fw = 24 * MM;
  const fh = 30 * MM;
  doc.strokeColor(NAVY).lineWidth(0.8).rect(fx, fy, fw, fh).stroke();
  if (fotoPath && fs.existsSync(fotoPath)) {
    try {
      doc.image(fotoPath, fx + 1, fy + 1, { fit: [fw - 2, fh - 2], align: "center", valign: "center" });
    } catch (_) {}
  }

  const tx = 32 * MM;
  const maxTw = W - tx - 3 * MM;
  doc.fillColor("#000000");
  doc.font("Helvetica-Bold").fontSize(9)
    .text(fit(doc, String(c.ap_paterno || "").toUpperCase(), "Helvetica-Bold", 9, maxTw), tx, 15.5 * MM, { lineBreak: false })
    .text(fit(doc, String(c.ap_materno || "").toUpperCase(), "Helvetica-Bold", 9, maxTw), tx, 20 * MM, { lineBreak: false });
  doc.font("Helvetica-Bold").fontSize(8.5)
    .text(fit(doc, String(c.nombres || "").toUpperCase(), "Helvetica-Bold", 8.5, maxTw), tx, 24.5 * MM, { lineBreak: false });
  doc.font("Helvetica").fontSize(7.5)
    .text(fit(doc, "Ing. " + (c.especialidad || ""), "Helvetica", 7.5, maxTw), tx, 29.8 * MM, { lineBreak: false })
    .text("DNI: " + (c.dni || ""), tx, 34 * MM, { lineBreak: false });
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(9)
    .text("N° Reg. CIP: " + (c.reg_cip || "EN TRÁMITE"), tx, 39.5 * MM, { lineBreak: false });

  doc.fillColor(NAVY).rect(0, H - 3.5 * MM, W, 3.5 * MM).fill();
  doc.fillColor("#ffffff").font("Helvetica").fontSize(5.5)
    .text(`Ficha emitida ${fdate(todayIso())} · La habilidad se verifica en el certificado vigente`, 0, H - 2.6 * MM, {
      width: W,
      align: "center",
      lineBreak: false,
    });

  doc.end();
  return done;
}

// ------------------------------------------------------------------ Constancias
async function docBase(titulo, parrafosSegs, inst, firmante = "Decano Departamental") {
  const doc = new PDFDocument({ size: "A4", margins: { top: 22 * MM, bottom: 22 * MM, left: 25 * MM, right: 25 * MM } });
  const done = pdfToBuffer(doc);
  const x = 25 * MM;
  const w = doc.page.width - 50 * MM;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(14)
    .text(inst.INSTITUCION, x, 22 * MM, { width: w, align: "center" });
  doc.fillColor(GREY).font("Helvetica").fontSize(9)
    .text(inst.SEDE_INSTITUCION, { width: w, align: "center" });
  doc.moveDown(1.1);
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(16)
    .text(titulo, { width: w, align: "center" });
  doc.moveDown(1.1);

  for (const segs of parrafosSegs) {
    drawRichParagraph(doc, segs, x, doc.y, w, { font: "Helvetica", boldFont: "Helvetica-Bold", size: 11, lineGap: 3.5 });
    doc.moveDown(0.9);
  }

  doc.moveDown(0.8);
  doc.fillColor("#000000").font("Helvetica").fontSize(11)
    .text(`${inst.CIUDAD}, ${fechaLarga()}`, x, doc.y, { width: w, align: "right" });

  const sy = doc.y + 42 * MM;
  const sigW = 70 * MM;
  const sigX = (doc.page.width - sigW) / 2;
  doc.strokeColor("#000000").lineWidth(0.8).moveTo(sigX, sy).lineTo(sigX + sigW, sy).stroke();
  doc.fillColor("#000000").font("Helvetica").fontSize(9)
    .text(firmante, sigX, sy + 2 * MM, { width: sigW, align: "center" });
  doc.fillColor(GREY).font("Helvetica").fontSize(9)
    .text(inst.SEDE_INSTITUCION, sigX, doc.y + 1, { width: sigW, align: "center" });

  doc.end();
  return done;
}

function constanciaTramite(c, inst) {
  const n = nombreCol(c);
  return docBase("CONSTANCIA DE TRÁMITE DE COLEGIATURA", [
    [
      { text: `El ${inst.SEDE_INSTITUCION} del ${inst.INSTITUCION} deja constancia de que el(la) Ing. ` },
      { text: n, bold: true },
      { text: ", identificado(a) con DNI N° " },
      { text: String(c.dni || ""), bold: true },
      { text: ", egresado(a) de " },
      { text: String(c.universidad || ""), bold: true },
      { text: ", especialidad de " },
      { text: String(c.especialidad || ""), bold: true },
      { text: ", ha iniciado el trámite de su colegiatura en esta sede (" },
      { text: String(c.sede || ""), bold: true },
      { text: "), encontrándose su expediente " },
      { text: "EN TRÁMITE", bold: true },
      { text: "." },
    ],
    [
      { text: "Se expide la presente a solicitud del interesado(a) para los fines que estime convenientes. La presente constancia no acredita la condición de colegiado ni de hábil." },
    ],
  ], inst);
}

function constanciaNoAdeudo(c, inst) {
  const n = nombreCol(c);
  return docBase("CONSTANCIA DE NO ADEUDO", [
    [
      { text: `El ${inst.SEDE_INSTITUCION} del ${inst.INSTITUCION} hace constar que el(la) Ing. ` },
      { text: n, bold: true },
      { text: ", con Registro CIP N° " },
      { text: String(c.reg_cip || ""), bold: true },
      { text: " y DNI N° " },
      { text: String(c.dni || ""), bold: true },
      { text: ", especialidad de " },
      { text: String(c.especialidad || ""), bold: true },
      { text: ", " },
      { text: "NO REGISTRA ADEUDO PENDIENTE", bold: true },
      { text: " por concepto de cuotas sociales, multas u otros conceptos con esta institución, a la fecha de emisión de la presente." },
    ],
    [
      { text: "Se expide la presente a solicitud del interesado(a) para los fines que estime convenientes." },
    ],
  ], inst);
}

// ------------------------------------------------------------------ Certificado de habilidad
async function certificado(cert, inst, verifyUrl) {
  const doc = new PDFDocument({ size: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  const done = pdfToBuffer(doc);
  const W = doc.page.width;
  const H = doc.page.height;

  // Marco doble rojo
  doc.strokeColor(RED).lineWidth(3).rect(10 * MM, 10 * MM, W - 20 * MM, H - 20 * MM).stroke();
  doc.lineWidth(0.8).rect(13 * MM, 13 * MM, W - 26 * MM, H - 26 * MM).stroke();

  const nro = `${cert.tipo}-${String(parseInt(cert.numero, 10)).padStart(7, "0")}`;
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(10)
    .text(`N° ${nro}`, 0, 21 * MM, { width: W - 22 * MM, align: "right", lineBreak: false });
  doc.font("Helvetica").fontSize(8)
    .text(cert.sede_nombre || inst.SEDE_INSTITUCION, 0, 25.5 * MM, { width: W - 22 * MM, align: "right", lineBreak: false });

  doc.fillColor("#000000").font("Times-Bold").fontSize(16)
    .text(inst.INSTITUCION, 0, 29 * MM, { width: W, align: "center", lineBreak: false });
  doc.fillColor(RED).font("Times-Bold").fontSize(24)
    .text("Certificado de Habilidad", 0, 39 * MM, { width: W, align: "center", lineBreak: false });

  const x = 25 * MM;
  const y0 = 59 * MM;

  function linea(label, value, yPos, wEnd = W - 25 * MM) {
    doc.fillColor("#000000").font("Times-Roman").fontSize(11);
    doc.text(label, x, yPos, { lineBreak: false });
    const xv = x + doc.widthOfString(label) + 3 * MM;
    const valFitted = fit(doc, value, "Times-Bold", 11, wEnd - xv - 2 * MM);
    doc.font("Times-Bold").fontSize(11).text(valFitted, xv + 1 * MM, yPos - 0.5, { lineBreak: false });
    doc.strokeColor("#000000").lineWidth(0.4).moveTo(xv, yPos + 4 * MM).lineTo(wEnd, yPos + 4 * MM).stroke();
  }

  doc.fillColor("#000000").font("Times-Roman").fontSize(11)
    .text("Los que suscriben certifican que:", x, y0, { lineBreak: false });
  linea("El Ingeniero(a):", nombreCol(cert), y0 + 9 * MM);
  linea("Adscrito al Consejo Departamental de:", "MOQUEGUA", y0 + 19 * MM);
  linea("Con Registro de Matrícula del CIP N°:", cert.reg_cip || "", y0 + 29 * MM, W / 2 + 12 * MM);

  doc.fillColor("#000000").font("Times-Roman").fontSize(11)
    .text("Incorporado:", W / 2 + 15 * MM, y0 + 29 * MM, { lineBreak: false });
  doc.font("Times-Bold").fontSize(10)
    .text(fdate(cert.fecha_incorporacion), W / 2 + 39 * MM, y0 + 29 * MM, { lineBreak: false });
  linea("Especialidad:", cert.especialidad || "", y0 + 39 * MM);

  drawRichParagraph(doc, [
    { text: "De conformidad con la Ley N° 28858, Ley que complementa a la Ley N° 16053 del Ejercicio Profesional y el Estatuto del Colegio de Ingenieros del Perú, " },
    { text: "SE ENCUENTRA COLEGIADO Y HÁBIL", bold: true },
    { text: ", en consecuencia está autorizado para ejercer la Profesión de Ingeniero (a)." },
  ], x, y0 + 50 * MM, W - 50 * MM, { font: "Times-Roman", boldFont: "Times-Bold", size: 11, lineGap: 2 });

  let yy = doc.y + 8 * MM;

  function caja(label, value, yTop, h = 9 * MM) {
    doc.fillColor("#000000").font("Times-Bold").fontSize(8.5)
      .text(label, x, yTop + 3 * MM, { lineBreak: false });
    doc.strokeColor("#000000").lineWidth(0.6)
      .rect(x + 34 * MM, yTop, W - 50 * MM - 34 * MM, h).stroke();
    const fitted = fit(doc, value, "Helvetica", 9.5, W - 50 * MM - 38 * MM);
    doc.font("Helvetica").fontSize(9.5)
      .text(fitted, x + 36 * MM, yTop + 3 * MM, { lineBreak: false });
  }

  caja("ASUNTO", cert.asunto, yy);
  caja("ENTIDAD O PROPIETARIO", cert.entidad_propietario, yy + 12 * MM);
  caja("LUGAR", cert.lugar, yy + 24 * MM);
  yy += 40 * MM;

  // Vigencia
  const vg = parseDateParts(cert.vigencia_hasta);
  const bx = W / 2 - 35 * MM;
  const bw = 70 * MM;
  doc.fillColor(RED).rect(bx, yy, bw, 6 * MM).fill();
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.5)
    .text("EL PRESENTE DOCUMENTO TIENE VIGENCIA HASTA", bx, yy + 1.8 * MM, { width: bw, align: "center", lineBreak: false });
  doc.strokeColor(RED).lineWidth(0.7).rect(bx, yy + 6 * MM, bw, 16 * MM).stroke();

  const colsVig = [
    ["DÍA", String(vg.d).padStart(2, "0")],
    ["MES", String(vg.m).padStart(2, "0")],
    ["AÑO", String(vg.y)],
  ];
  colsVig.forEach(([lab, val], i) => {
    const cx = bx + (i * bw) / 3;
    const cw = bw / 3;
    doc.fillColor("#000000").font("Helvetica").fontSize(7)
      .text(lab, cx, yy + 8.5 * MM, { width: cw, align: "center", lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(12)
      .text(val, cx, yy + 14.5 * MM, { width: cw, align: "center", lineBreak: false });
  });
  yy += 30 * MM;

  const fe = parseDateParts(cert.fecha_emision);
  doc.fillColor("#000000").font("Times-Roman").fontSize(11)
    .text(`${inst.CIUDAD}, ${fe.d} de ${MESES[fe.m - 1]} del ${fe.y}`, x, yy, {
      width: W - 50 * MM,
      align: "right",
      lineBreak: false,
    });
  yy += 11 * MM;

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20)
    .text("VÁLIDO SOLO ORIGINAL", 0, yy, { width: W, align: "center", lineBreak: false });
  yy += 26 * MM;

  doc.strokeColor("#000000").lineWidth(0.6);
  doc.moveTo(35 * MM, yy).lineTo(90 * MM, yy).stroke();
  doc.moveTo(W - 90 * MM, yy).lineTo(W - 35 * MM, yy).stroke();
  doc.fillColor("#000000").font("Helvetica").fontSize(8)
    .text("Decano Departamental", 35 * MM, yy + 2 * MM, { width: 55 * MM, align: "center", lineBreak: false })
    .text("Consejo Departamental", W - 90 * MM, yy + 2 * MM, { width: 55 * MM, align: "center", lineBreak: false })
    .text("Colegio de Ingenieros del Perú", W - 90 * MM, yy + 6 * MM, { width: 55 * MM, align: "center", lineBreak: false });

  // QR
  const qrBuf = await QRCode.toBuffer(verifyUrl, { margin: 0, width: 220 });
  const qrSize = 22 * MM;
  doc.image(qrBuf, 20 * MM, H - 40 * MM, { width: qrSize, height: qrSize });
  doc.fillColor(GREY).font("Helvetica").fontSize(6)
    .text("Verifique la autenticidad de este certificado", 44 * MM, H - 26 * MM, { lineBreak: false })
    .text("escaneando el código QR.", 44 * MM, H - 23 * MM, { lineBreak: false });

  if (cert.estado === "ANULADO") {
    doc.save();
    doc.fillColor("#cc0000").fillOpacity(0.25);
    doc.translate(W / 2, H / 2).rotate(-35);
    doc.font("Helvetica-Bold").fontSize(90)
      .text("ANULADO", -250, -45, { width: 500, align: "center", lineBreak: false });
    doc.restore();
  }

  doc.end();
  return done;
}

module.exports = {
  furC,
  carnet,
  constanciaTramite,
  constanciaNoAdeudo,
  certificado,
};
