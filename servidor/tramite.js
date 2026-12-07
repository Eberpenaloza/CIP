"use strict";
/** Módulo de negocio · Trámite documentario. */
const {
  audit, call, execute, query, scalar, transaction, withConnection,
} = require("../datos/conexion");
const {
  API, Recurso, asyncHandler, can, getUser, need,
} = require("./nucleo");
const {
  ALLOWED_DOCS, ApiError, exportResponse, fieldMeta, parseDateParts, readBody, rowForForm, saveUpload,
} = require("./util");

const SIMPLE = (name, label, extra = {}) => ({
  name,
  label,
  required: true,
  maxlength: extra.maxlength || 100,
  ...extra,
});

const OPT_OFI = "SELECT id_oficina, nombre FROM oficina ORDER BY nombre";
const OPT_PRI = "SELECT id_prioridad, nombre FROM prioridad ORDER BY id_prioridad";
const OPT_TDOC = "SELECT id_tipo_documento, nombre FROM tipo_documento ORDER BY nombre";
const OPT_ACC = "SELECT id_accion, nombre FROM accion_tramite ORDER BY id_accion";
const CERRADAS = new Set(["finalizado", "rechazado"]);

// ----------------------------------------------------------------- tablas de apoyo
new Recurso({
  key: "oficina",
  title: "Oficinas a derivar",
  singular: "Oficina",
  modulo: "TRAMITE",
  table: "oficina",
  pk: "id_oficina",
  fields: [SIMPLE("nombre", "Nombre de la oficina", { maxlength: 80 })],
  columns: [["nombre", "Oficina"]],
  order: "nombre",
});

new Recurso({
  key: "accion_tramite",
  title: "Acciones de trámite",
  singular: "Acción",
  modulo: "TRAMITE",
  table: "accion_tramite",
  pk: "id_accion",
  fields: [SIMPLE("nombre", "Acción (Pase a, Observado, Rechazado, Finalizado…)", { maxlength: 40 })],
  columns: [["nombre", "Acción"]],
  order: "id_accion",
  note:
    "Las acciones 'Finalizado' y 'Rechazado' cierran el expediente. La acción 'Recibido' (código 5) la usa el sistema al registrar un expediente: no la elimine.",
});

new Recurso({
  key: "prioridad",
  title: "Prioridades",
  singular: "Prioridad",
  modulo: "TRAMITE",
  table: "prioridad",
  pk: "id_prioridad",
  fields: [SIMPLE("nombre", "Prioridad", { maxlength: 20 })],
  columns: [["nombre", "Prioridad"]],
  order: "id_prioridad",
});

new Recurso({
  key: "tipo_documento",
  title: "Tipos de documento",
  singular: "Tipo de documento",
  modulo: "TRAMITE",
  table: "tipo_documento",
  pk: "id_tipo_documento",
  fields: [SIMPLE("nombre", "Tipo de documento", { maxlength: 40 })],
  columns: [["nombre", "Tipo de documento"]],
  order: "nombre",
});

// ----------------------------------------------------------------- expedientes
const BASE = `FROM expediente e
  JOIN tipo_documento td ON td.id_tipo_documento=e.id_tipo_documento
  JOIN prioridad pr ON pr.id_prioridad=e.id_prioridad
  LEFT JOIN colegiado c ON c.id_colegiado=e.id_colegiado
  JOIN mov_expediente m ON m.id_expediente=e.id_expediente
       AND m.nro_registro=(SELECT MAX(x.nro_registro) FROM mov_expediente x WHERE x.id_expediente=e.id_expediente)
  JOIN oficina o ON o.id_oficina=m.id_oficina_destino
  JOIN accion_tramite a ON a.id_accion=m.id_accion`;

const FILTROS = [
  { name: "nro", label: "N° de expediente", like: true, sql: "e.nro_expediente LIKE ?" },
  {
    name: "q", label: "Remitente / asunto / N° documento", like: true, wide: true,
    sql: "(e.asunto LIKE ? OR e.remitente LIKE ? OR e.nro_documento LIKE ? OR CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ?)",
  },
  { name: "desde", label: "Registrado desde", type: "date", sql: "DATE(e.fecha_hora)>=?" },
  { name: "hasta", label: "Registrado hasta", type: "date", sql: "DATE(e.fecha_hora)<=?" },
  { name: "id_oficina", label: "Oficina actual", type: "select", options: OPT_OFI, sql: "m.id_oficina_destino=?" },
  { name: "id_accion", label: "Última acción", type: "select", options: OPT_ACC, sql: "m.id_accion=?" },
  { name: "id_prioridad", label: "Prioridad", type: "select", options: OPT_PRI, sql: "e.id_prioridad=?" },
  { name: "id_tipo_documento", label: "Tipo de documento", type: "select", options: OPT_TDOC, sql: "e.id_tipo_documento=?" },
  {
    name: "abiertos", label: "Situación", type: "select", sql: null,
    options: [["1", "Solo en trámite (no finalizados ni rechazados)"], ["0", "Solo cerrados"]],
  },
];

const FIELDS = [
  { type: "section", label: "Remitente", name: "_s1" },
  { name: "id_colegiado", label: "Colegiado remitente (déjelo vacío si es otro remitente)", type: "colpick", wide: true },
  { name: "remitente", label: "Remitente — varios (institución, empresa, persona)", maxlength: 150, wide: true },
  { type: "section", label: "Documento", name: "_s2" },
  { name: "id_tipo_documento", label: "Tipo de documento", type: "select", required: true, options: OPT_TDOC },
  { name: "nro_documento", label: "N° de documento", required: true, maxlength: 30 },
  { name: "id_oficina_destino", label: "Dirigido a (oficina)", type: "select", required: true, options: OPT_OFI },
  { name: "atencion_a", label: "Con atención a", maxlength: 100 },
  { name: "asunto", label: "Asunto", required: true, maxlength: 250, wide: true },
  { name: "folios", label: "Folios", type: "number", step: "1", min: 1, required: true },
  { name: "id_prioridad", label: "Prioridad", type: "select", required: true, options: OPT_PRI },
  { name: "observacion", label: "Observación", maxlength: 200, wide: true },
  { name: "adjunto", label: "Documento adjunto (PDF, imagen, Word, Excel)", type: "file" },
];
const EDIT_FIELDS = FIELDS.filter((f) => f.name !== "id_oficina_destino");

function validar(d) {
  if (!d.id_colegiado && !d.remitente) {
    throw new Error("Seleccione el colegiado remitente o escriba el nombre del remitente.");
  }
  if (d.id_colegiado) d.remitente = null;
  d.folios = Math.trunc(Number(d.folios));
}

async function crearExpediente(body) {
  const { data: d, errors } = await readBody(FIELDS, body);
  if (errors.length) throw new ApiError(errors.join(" "));
  try {
    validar(d);
  } catch (e) {
    throw new ApiError(e.message);
  }

  const nro = await withConnection(async (conn) => {
    await conn.query("CALL sp_registrar_expediente(?,?,?,?,?,?,?,?,?,?,@nro_exp)", [
      d.id_colegiado, d.remitente, d.id_tipo_documento, d.nro_documento, d.id_oficina_destino,
      d.atencion_a, d.asunto, d.folios, d.id_prioridad, getUser().id_usuario,
    ]);
    const [rows] = await conn.query("SELECT @nro_exp AS n");
    return rows[0].n;
  });

  if (d.observacion) {
    await execute("UPDATE expediente SET observacion=? WHERE nro_expediente=?", [d.observacion, nro]);
  }
  const eid = await scalar("SELECT id_expediente FROM expediente WHERE nro_expediente=?", [nro]);
  await audit("CREAR", "expediente", eid, `Expediente ${nro}`);
  return { id: eid, mensaje: `Expediente registrado con el N° ${nro}.` };
}

async function adjuntar(id, file) {
  const ruta = saveUpload(file, "expedientes", ALLOWED_DOCS);
  await execute("UPDATE expediente SET documento_adjunto=? WHERE id_expediente=?", [ruta, id]);
  await audit("MODIFICAR", "expediente", id, "Documento adjunto");
}

new Recurso({
  key: "expediente",
  title: "Expedientes de trámite documentario",
  singular: "Expediente",
  modulo: "TRAMITE",
  table: "expediente",
  pk: "id_expediente",
  fields: FIELDS,
  columns: [
    ["nro_expediente", "N° expediente"], ["fecha_hora", "Fecha y hora"], ["tipo_remitente", "Tipo remitente"],
    ["remitente", "Remitente"], ["tipo_doc", "Tipo doc."], ["nro_documento", "N° doc."],
    ["asunto", "Asunto"], ["prioridad", "Prioridad", "badge"], ["oficina_actual", "Oficina actual"],
    ["ultima_accion", "Última acción"], ["movimientos", "Mov.", "int"],
  ],
  select: `SELECT e.id_expediente, e.nro_expediente, e.fecha_hora, IF(e.id_colegiado IS NULL,'VARIOS','COLEGIADO') AS tipo_remitente,
    COALESCE(e.remitente, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres)) AS remitente, td.nombre AS tipo_doc,
    e.nro_documento, e.asunto, pr.nombre AS prioridad, o.nombre AS oficina_actual, a.nombre AS ultima_accion,
    m.nro_registro AS movimientos ${BASE} {where}`,
  order: "e.fecha_hora DESC",
  filters: FILTROS,
  custom_create: crearExpediente,
  can_delete: false,
  new_label: "Registrar expediente",
  uploads: { adjunto: adjuntar },
  defaults: { folios: 1 },
  intro: "El N° de expediente, la fecha y la hora los genera el sistema automáticamente.",
  where_hook: (w, a) => {
    if (a.abiertos === "1") w.add("LOWER(a.nombre) NOT IN ('finalizado','rechazado')");
    else if (a.abiertos === "0") w.add("LOWER(a.nombre) IN ('finalizado','rechazado')");
  },
  row_actions: [{ name: "seguimiento", label: "Seguimiento", kind: "nav", link: "expediente/{id}" }],
});

async function getExp(id) {
  const e = await query(
    `SELECT e.*, td.nombre AS tipo_doc, pr.nombre AS prioridad, od.nombre AS oficina_inicial, u.nombre AS usuario,
      IF(e.id_colegiado IS NULL,'VARIOS','COLEGIADO') AS tipo_remitente,
      COALESCE(e.remitente, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres)) AS remitente_nombre
      FROM expediente e JOIN tipo_documento td ON td.id_tipo_documento=e.id_tipo_documento
      JOIN prioridad pr ON pr.id_prioridad=e.id_prioridad JOIN oficina od ON od.id_oficina=e.id_oficina_destino
      JOIN usuario u ON u.id_usuario=e.id_usuario LEFT JOIN colegiado c ON c.id_colegiado=e.id_colegiado
      WHERE e.id_expediente=?`,
    [id],
    true
  );
  if (!e) throw new ApiError("Expediente no encontrado.", 404);
  return e;
}

function getMovs(id) {
  return query(
    `SELECT m.nro_registro, m.fecha_recepcion, o.nombre AS oficina, a.nombre AS accion, m.observacion, u.nombre AS usuario
     FROM mov_expediente m JOIN oficina o ON o.id_oficina=m.id_oficina_destino
     JOIN accion_tramite a ON a.id_accion=m.id_accion JOIN usuario u ON u.id_usuario=m.id_usuario
     WHERE m.id_expediente=? ORDER BY m.nro_registro`,
    [id]
  );
}

API.get("/tramite/:id(\\d+)/seguimiento", asyncHandler(async (req, res) => {
  need("TRAMITE", "VER");
  const id = parseInt(req.params.id, 10);
  const e = await getExp(id);
  const movs = await getMovs(id);

  if (req.query.fmt === "pdf" || req.query.fmt === "xlsx") {
    const pad2 = (n) => String(n).padStart(2, "0");
    for (const m of movs) {
      const p = parseDateParts(m.fecha_recepcion);
      m.fecha = p ? `${pad2(p.d)}/${pad2(p.m)}/${p.y}` : "";
      m.hora = p ? `${pad2(p.hh)}:${pad2(p.mm)}` : "";
    }
    const cols = [
      ["nro_registro", "N° registro"], ["fecha", "Fecha de recepción"], ["hora", "Hora"],
      ["oficina", "Pase a (oficina)"], ["accion", "Acción"], ["observacion", "Observación"], ["usuario", "Registró"],
    ];
    return exportResponse(
      res,
      req.query.fmt,
      `Seguimiento del expediente ${e.nro_expediente}`,
      cols,
      movs,
      `Asunto: ${e.asunto}`
    );
  }

  const cerrado = Boolean(movs.length && CERRADAS.has(String(movs[movs.length - 1].accion).toLowerCase()));
  const oficinas = await query("SELECT id_oficina AS id, nombre FROM oficina ORDER BY nombre");
  const accionesAll = await query("SELECT id_accion AS id, nombre FROM accion_tramite ORDER BY id_accion");
  res.json({
    expediente: e,
    movimientos: movs,
    cerrado,
    oficinas,
    acciones: accionesAll.filter((a) => String(a.nombre).toLowerCase() !== "recibido"),
    permisos: {
      derivar: can("TRAMITE", "CREAR"),
      modificar: can("TRAMITE", "MODIFICAR"),
      eliminar: can("TRAMITE", "ELIMINAR"),
    },
  });
}));

API.get("/tramite/:id(\\d+)/editar", asyncHandler(async (req, res) => {
  need("TRAMITE", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const e = await getExp(id);
  res.json({
    fields: await fieldMeta(EDIT_FIELDS),
    valores: await rowForForm(EDIT_FIELDS, e),
  });
}));

API.put("/tramite/:id(\\d+)", asyncHandler(async (req, res) => {
  need("TRAMITE", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const e = await getExp(id);
  const { data: d, errors } = await readBody(EDIT_FIELDS, req.body || {});
  if (errors.length) throw new ApiError(errors.join(" "));
  try {
    validar(d);
  } catch (ex) {
    throw new ApiError(ex.message);
  }
  const cols = Object.keys(d);
  const setSql = cols.map((c) => `${c}=?`).join(",");
  await execute(`UPDATE expediente SET ${setSql} WHERE id_expediente=?`, [...cols.map((c) => d[c]), id]);
  await audit("MODIFICAR", "expediente", id, `Expediente ${e.nro_expediente} modificado`);
  res.json({ ok: true, mensaje: "Expediente actualizado.", id });
}));

API.delete("/tramite/:id(\\d+)", asyncHandler(async (req, res) => {
  need("TRAMITE", "ELIMINAR");
  const id = parseInt(req.params.id, 10);
  const e = await getExp(id);
  await transaction(async () => {
    await execute("DELETE FROM mov_expediente WHERE id_expediente=?", [id]);
    await execute("DELETE FROM expediente WHERE id_expediente=?", [id]);
  });
  await audit("ELIMINAR", "expediente", id, `Expediente ${e.nro_expediente} eliminado`);
  res.json({ ok: true, mensaje: "Expediente eliminado junto con su seguimiento." });
}));

API.post("/tramite/:id(\\d+)/derivar", asyncHandler(async (req, res) => {
  need("TRAMITE", "CREAR");
  const id = parseInt(req.params.id, 10);
  const e = await getExp(id);
  const f = req.body || {};
  await call("sp_derivar_expediente", [
    e.nro_expediente,
    f.id_oficina,
    f.id_accion,
    f.observacion || null,
    getUser().id_usuario,
  ]);
  await audit("DERIVAR", "expediente", id, `${e.nro_expediente} -> oficina ${f.id_oficina}`);
  res.json({ ok: true, mensaje: "Movimiento registrado en el seguimiento del expediente." });
}));

API.get("/tramite/buscar", asyncHandler(async (req, res) => {
  need("TRAMITE", "VER");
  const nro = String(req.query.nro || "").trim();
  const r = nro
    ? await query(
        "SELECT id_expediente FROM expediente WHERE nro_expediente=? OR nro_expediente LIKE ? ORDER BY fecha_hora DESC LIMIT 1",
        [nro, `%-${nro.padStart(6, "0")}`],
        true
      )
    : null;
  if (!r) throw new ApiError("No se encontró el expediente indicado.", 404);
  res.json({ id: r.id_expediente });
}));
