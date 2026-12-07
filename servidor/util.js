"use strict";
/** Utilidades de la capa de negocio: formato, filtros SQL, validación y exportación PDF/Excel. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const config = require("../config");
const { getContext, query } = require("../datos/conexion");

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre",
];

class ApiError extends Error {
  constructor(msg, status = 400) {
    super(msg);
    this.msg = msg;
    this.status = status;
  }
}

// ----------------------------------------------------------------- formato
function pad2(n) {
  return String(n).padStart(2, "0");
}

function parseDateParts(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) {
    return {
      y: v.getFullYear(),
      m: v.getMonth() + 1,
      d: v.getDate(),
      hh: v.getHours(),
      mm: v.getMinutes(),
      hasTime: true,
    };
  }
  const s = String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (!m) return null;
  return {
    y: parseInt(m[1], 10),
    m: parseInt(m[2], 10),
    d: parseInt(m[3], 10),
    hh: m[4] !== undefined ? parseInt(m[4], 10) : 0,
    mm: m[5] !== undefined ? parseInt(m[5], 10) : 0,
    hasTime: m[4] !== undefined,
  };
}

function fdate(v) {
  if (v === null || v === undefined) return "";
  const p = parseDateParts(v);
  if (p) return `${pad2(p.d)}/${pad2(p.m)}/${p.y}`;
  return String(v);
}

function fdt(v) {
  if (v === null || v === undefined) return "";
  const p = parseDateParts(v);
  if (p) {
    return p.hasTime
      ? `${pad2(p.d)}/${pad2(p.m)}/${p.y} ${pad2(p.hh)}:${pad2(p.mm)}`
      : `${pad2(p.d)}/${pad2(p.m)}/${p.y}`;
  }
  return String(v);
}

function money(v) {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function cell(v, kind = null) {
  if (v === null || v === undefined) return "";
  if (kind === "money") return money(v);
  if (kind === "int") {
    const n = Number(v);
    return Number.isFinite(n) ? String(Math.trunc(n)) : String(v);
  }
  if (v instanceof Date) return fdt(v);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return fdt(s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fdate(s);
  return s;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fechaLarga(d = new Date()) {
  const p = parseDateParts(d) || parseDateParts(todayIso());
  return `${p.d} de ${MESES[p.m - 1]} de ${p.y}`;
}

// ----------------------------------------------------------------- WHERE
class Where {
  constructor() {
    this.c = [];
    this.a = [];
  }

  add(cond, ...args) {
    this.c.push(cond);
    this.a.push(...args);
    return this;
  }

  get sql() {
    return this.c.length ? " WHERE " + this.c.join(" AND ") : "";
  }

  get args() {
    return this.a;
  }
}

function applyFilters(filters, source) {
  const w = new Where();
  for (const f of filters || []) {
    if (f.type === "checkgroup" || !f.sql) continue;
    const raw = source ? source[f.name] : "";
    const v = Array.isArray(raw) ? String(raw[0] || "").trim() : String(raw || "").trim();
    if (!v) continue;
    const n = (f.sql.match(/\?/g) || []).length;
    const val = f.like ? `%${v}%` : v;
    w.add(f.sql, ...Array(n).fill(val));
  }
  return w;
}

// ----------------------------------------------------------------- colegiados (selector)
async function resolveColegiado(text) {
  if (!text) return null;
  const token = String(text).split("·")[0].trim();
  if (!token) return null;
  const r = await query(
    "SELECT id_colegiado FROM colegiado WHERE reg_cip=? OR dni=? LIMIT 1",
    [token, token],
    true
  );
  return r ? r.id_colegiado : null;
}

async function colegiadoLabel(idCol) {
  const r = await query(
    "SELECT reg_cip, dni, ap_paterno, ap_materno, nombres FROM colegiado WHERE id_colegiado=?",
    [idCol],
    true
  );
  if (!r) return "";
  return `${r.reg_cip || r.dni} · ${r.ap_paterno} ${r.ap_materno}, ${r.nombres}`;
}

async function colegiadosLista() {
  const rows = await query(
    "SELECT reg_cip, dni, ap_paterno, ap_materno, nombres FROM colegiado ORDER BY ap_paterno, ap_materno, nombres"
  );
  return rows.map((r) => `${r.reg_cip || r.dni} · ${r.ap_paterno} ${r.ap_materno}, ${r.nombres}`);
}

// ----------------------------------------------------------------- campos / formularios
async function resolveOpts(f) {
  let o = f.options;
  if (o === undefined || o === null) return [];
  if (typeof o === "function") o = await o();
  if (typeof o === "string") {
    const rows = await query(o);
    return rows.map((r) => {
      const vals = Object.values(r);
      return [vals[0], vals.length > 1 ? vals[1] : vals[0]];
    });
  }
  return o.map((x) => (Array.isArray(x) ? [x[0], x[1]] : [x, x]));
}

const PUBLIC_KEYS = [
  "name", "label", "type", "required", "maxlength", "help", "wide",
  "placeholder", "step", "min", "max", "accept", "rows", "blank",
  "readonly", "upper", "default",
];

async function fieldMeta(fields) {
  const out = [];
  for (const f of fields) {
    const d = {};
    for (const k of PUBLIC_KEYS) {
      if (k in f && typeof f[k] !== "function") d[k] = f[k];
    }
    if (!d.type) d.type = "text";
    if (d.type === "select" || d.type === "checkgroup") {
      d.opts = await resolveOpts(f);
    }
    out.push(d);
  }
  return out;
}

async function readBody(fields, body) {
  const data = {};
  const errors = [];
  const src = body || {};

  for (const f of fields) {
    const t = f.type || "text";
    const n = f.name;
    if (t === "section" || t === "file") continue;

    const raw = src[n];
    if (t === "checkbox") {
      data[n] = [1, true, "1", "on", "true"].includes(raw) ? 1 : 0;
      continue;
    }

    let v = raw === null || raw === undefined ? "" : String(raw).trim();
    if (t === "datetime") v = v.replace("T", " ");

    if (v === "") {
      if (f.required) errors.push(`${f.label} es obligatorio.`);
      data[n] = null;
      continue;
    }

    if (t === "number") {
      const num = Number(v);
      if (!Number.isFinite(num)) {
        errors.push(`${f.label} debe ser un número.`);
        continue;
      }
      v = num;
    } else if (t === "colpick") {
      const cid = await resolveColegiado(v);
      if (cid === null) {
        errors.push(`${f.label}: seleccione un colegiado de la lista (N° CIP o DNI).`);
        continue;
      }
      data[n] = cid;
      continue;
    } else if (f.upper) {
      v = v.toUpperCase();
    }

    data[n] = v;
  }

  return { data, errors };
}

async function rowForForm(fields, row) {
  const vals = {};
  for (const f of fields) {
    const n = f.name;
    if (["section", "file"].includes(f.type) || f.virtual) continue;
    let v = row[n];
    if (f.type === "colpick" && v) {
      v = await colegiadoLabel(v);
    }
    vals[n] = v;
  }
  return vals;
}

const ALLOWED_DOCS = new Set(["pdf", "jpg", "jpeg", "png", "doc", "docx", "xls", "xlsx", "txt"]);
const ALLOWED_IMG = new Set(["jpg", "jpeg", "png"]);

function secureFilename(filename) {
  const base = path.basename(String(filename || "archivo"));
  const clean = base
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "");
  return clean || "archivo";
}

function saveUpload(file, subdir, allowed) {
  if (!file || !file.originalname) return null;
  const name = secureFilename(file.originalname);
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (!allowed.has(ext)) {
    throw new ApiError("Tipo de archivo no permitido (" + Array.from(allowed).sort().join(", ") + ").");
  }
  const folder = path.join(config.UPLOAD_DIR, subdir);
  fs.mkdirSync(folder, { recursive: true });
  const finalName = `${crypto.randomBytes(6).toString("hex")}_${name}`;
  fs.writeFileSync(path.join(folder, finalName), file.buffer);
  return `${subdir}/${finalName}`;
}

// ----------------------------------------------------------------- exportación
function stamp() {
  const u = getContext()?.user;
  const now = new Date();
  const s = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return `Emitido: ${s}` + (u ? ` · Usuario: ${u.nombre}` : "");
}

async function makeXlsx(title, cols, rows, subtitle = null) {
  const wb = new ExcelJS.Workbook();
  const wsName = (title.slice(0, 28) || "Reporte").replace(/[\\/?*[\]]/g, "-");
  const ws = wb.addWorksheet(wsName, { views: [{ state: "frozen", ySplit: 5 }] });

  const c1 = ws.getCell(1, 1);
  c1.value = `${config.INSTITUCION} - ${config.SEDE_INSTITUCION}`;
  c1.font = { bold: true, size: 12 };

  const c2 = ws.getCell(2, 1);
  c2.value = title;
  c2.font = { bold: true, size: 13, color: { argb: "FF1F2A5A" } };

  const c3 = ws.getCell(3, 1);
  c3.value = (subtitle ? subtitle + " | " : "") + stamp();
  c3.font = { italic: true, size: 9, color: { argb: "FF666666" } };

  const hr = 5;
  const widths = cols.map((c) => String(c[1]).length + 2);

  cols.forEach((c, idx) => {
    const hCell = ws.getCell(hr, idx + 1);
    hCell.value = c[1];
    hCell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    hCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A5A" } };
    hCell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });

  rows.forEach((r, rIdx) => {
    const rowNum = hr + 1 + rIdx;
    cols.forEach((c, cIdx) => {
      const key = c[0];
      const kind = c[2];
      let val = r[key];
      const xlCell = ws.getCell(rowNum, cIdx + 1);

      if (val !== null && val !== undefined) {
        if (typeof val === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(val)) {
          const p = parseDateParts(val);
          xlCell.value = new Date(Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm));
          xlCell.numFmt = "dd/mm/yyyy hh:mm";
        } else if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
          const p = parseDateParts(val);
          xlCell.value = new Date(Date.UTC(p.y, p.m - 1, p.d));
          xlCell.numFmt = "dd/mm/yyyy";
        } else if (kind === "money" || (typeof val === "number" && !Number.isInteger(val))) {
          xlCell.value = Number(val);
          xlCell.numFmt = "#,##0.00";
        } else {
          xlCell.value = val;
        }
      }
      widths[cIdx] = Math.min(Math.max(widths[cIdx], cell(r[key], kind).length + 2), 60);
    });
  });

  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function makePdf(title, cols, rows, subtitle = null) {
  return new Promise((resolve, reject) => {
    const isLandscape = cols.length > 5;
    const doc = new PDFDocument({
      size: "A4",
      layout: isLandscape ? "landscape" : "portrait",
      margins: { top: 36, bottom: 42, left: 36, right: 36 },
      bufferPages: true,
      info: { Title: title },
    });

    const chunks = [];
    doc.on("data", (ch) => chunks.push(ch));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const marginX = 36;
    const availW = pageW - marginX * 2;
    const bottomLimit = pageH - 46;

    // Encabezado
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#1f2a5a")
      .text(`${config.INSTITUCION} — ${config.SEDE_INSTITUCION}`, marginX, 34, { width: availW });
    doc.font("Helvetica-Bold").fontSize(13).fillColor("#000000")
      .text(title, { width: availW });
    doc.font("Helvetica").fontSize(8).fillColor("#666666")
      .text((subtitle ? subtitle + " · " : "") + stamp(), { width: availW });
    doc.moveDown(0.7);

    // Anchos proporcionales
    const weights = cols.map((c) => {
      let mx = String(c[1]).length;
      for (const r of rows.slice(0, 60)) {
        mx = Math.max(mx, cell(r[c[0]], c[2]).length);
      }
      return Math.min(Math.max(mx, 6), 38);
    });
    const totW = weights.reduce((a, b) => a + b, 0) || 1;
    const colWidths = weights.map((w) => (availW * w) / totW);

    const drawHeader = (yPos) => {
      doc.font("Helvetica-Bold").fontSize(7.5);
      let hMax = 16;
      cols.forEach((c, i) => {
        const th = doc.heightOfString(String(c[1]), { width: colWidths[i] - 6 });
        hMax = Math.max(hMax, th + 6);
      });
      let x = marginX;
      cols.forEach((c, i) => {
        doc.save();
        doc.rect(x, yPos, colWidths[i], hMax).fillAndStroke("#1f2a5a", "#bbbbbb");
        doc.fillColor("#ffffff").text(String(c[1]), x + 3, yPos + 3, {
          width: colWidths[i] - 6,
          align: "left",
        });
        doc.restore();
        x += colWidths[i];
      });
      return yPos + hMax;
    };

    let y = drawHeader(doc.y);

    const drawDataRow = (texts, zebra) => {
      doc.font("Helvetica").fontSize(7.5);
      let rowH = 14;
      texts.forEach((txt, i) => {
        const th = doc.heightOfString(txt, { width: colWidths[i] - 6 });
        rowH = Math.max(rowH, th + 5);
      });
      if (y + rowH > bottomLimit) {
        doc.addPage();
        y = drawHeader(36);
      }
      let x = marginX;
      const bg = zebra ? "#f3f5fa" : "#ffffff";
      texts.forEach((txt, i) => {
        doc.save();
        doc.rect(x, y, colWidths[i], rowH).fillAndStroke(bg, "#bbbbbb");
        doc.fillColor("#000000").font("Helvetica").fontSize(7.5).text(txt, x + 3, y + 2.5, {
          width: colWidths[i] - 6,
          align: ["money", "int"].includes(cols[i][2]) ? "right" : "left",
        });
        doc.restore();
        x += colWidths[i];
      });
      y += rowH;
    };

    if (!rows.length) {
      drawDataRow(["Sin registros", ...Array(cols.length - 1).fill("")], false);
    } else {
      rows.forEach((r, idx) => {
        const texts = cols.map((c) => cell(r[c[0]], c[2]));
        drawDataRow(texts, idx % 2 === 1);
      });
    }

    if (y + 18 > bottomLimit) {
      doc.addPage();
      y = 36;
    }
    doc.font("Helvetica").fontSize(8).fillColor("#666666")
      .text(`Total de registros: ${rows.length}`, marginX, y + 6);

    // Numeración de páginas
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.font("Helvetica").fontSize(7).fillColor("#666666")
        .text(`Página ${i + 1}`, marginX, pageH - 26, { width: availW, align: "right", lineBreak: false });
    }

    doc.end();
  });
}

async function exportResponse(res, fmt, title, cols, rows, subtitle = null) {
  const base = title.replace(/[^A-Za-z0-9ÁÉÍÓÚáéíóúÑñ]/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "reporte";
  const now = new Date();
  const stampStr = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}`;

  if (fmt === "xlsx") {
    const body = await makeXlsx(title, cols, rows, subtitle);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${base}_${stampStr}.xlsx"`);
    return res.send(body);
  }
  const body = await makePdf(title, cols, rows, subtitle);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${base}_${stampStr}.pdf"`);
  return res.send(body);
}

function pdfInline(res, data, filename) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  return res.send(data);
}

module.exports = {
  MESES,
  ApiError,
  fdate,
  fdt,
  money,
  cell,
  todayIso,
  addDaysIso,
  fechaLarga,
  parseDateParts,
  Where,
  applyFilters,
  resolveColegiado,
  colegiadoLabel,
  colegiadosLista,
  resolveOpts,
  fieldMeta,
  readBody,
  rowForForm,
  ALLOWED_DOCS,
  ALLOWED_IMG,
  saveUpload,
  makeXlsx,
  makePdf,
  exportResponse,
  pdfInline,
};
