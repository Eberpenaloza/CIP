"use strict";
/** Módulo de negocio · Colegiados y certificados de habilidad. */
const path = require("path");
const config = require("../config");
const {
  audit, call, execute, executeRc, query, scalar,
} = require("../datos/conexion");
const documentos = require("./documentos");
const {
  API, Proceso, Recurso, asyncHandler, can, getUser, need,
} = require("./nucleo");
const {
  ALLOWED_IMG, ApiError, colegiadosLista, money, pdfInline, readBody, saveUpload, todayIso,
} = require("./util");

const SIMPLE = (name, label, extra = {}) => ({
  name,
  label,
  required: true,
  maxlength: extra.maxlength || 100,
  ...extra,
});

// ----------------------------------------------------------------- tablas maestras
new Recurso({
  key: "universidad",
  title: "Universidades",
  singular: "Universidad",
  modulo: "COLEGIADOS",
  table: "universidad",
  pk: "id_universidad",
  fields: [SIMPLE("nombre", "Nombre de la universidad", { maxlength: 150 }), SIMPLE("pais", "País", { maxlength: 40 })],
  columns: [["nombre", "Universidad"], ["pais", "País"]],
  order: "nombre",
  defaults: { pais: "PERU" },
  filters: [{ name: "q", label: "Buscar", like: true, sql: "nombre LIKE ?" }],
});

new Recurso({
  key: "especialidad",
  title: "Especialidades",
  singular: "Especialidad",
  modulo: "COLEGIADOS",
  table: "especialidad",
  pk: "id_especialidad",
  fields: [SIMPLE("nombre", "Nombre de la especialidad", { maxlength: 80 })],
  columns: [["nombre", "Especialidad"]],
  order: "nombre",
});

new Recurso({
  key: "capitulo",
  title: "Capítulos",
  singular: "Capítulo",
  modulo: "COLEGIADOS",
  table: "capitulo",
  pk: "id_capitulo",
  fields: [SIMPLE("nombre", "Nombre del capítulo")],
  columns: [["nombre", "Capítulo"]],
  order: "nombre",
});

new Recurso({
  key: "sede",
  title: "Sedes y comités",
  singular: "Sede",
  modulo: "COLEGIADOS",
  table: "sede",
  pk: "id_sede",
  fields: [
    SIMPLE("nombre", "Nombre (Moquegua, Ilo, …)", { maxlength: 60 }),
    { name: "tipo", label: "Tipo", type: "select", required: true, options: ["SEDE", "COMITE"] },
  ],
  columns: [["nombre", "Sede"], ["tipo", "Tipo"]],
  order: "nombre",
});

new Recurso({
  key: "consejo",
  title: "Consejos departamentales",
  singular: "Consejo departamental",
  modulo: "COLEGIADOS",
  table: "consejo_departamental",
  pk: "id_cd",
  fields: [SIMPLE("nombre", "Nombre", { maxlength: 60 })],
  columns: [["nombre", "Consejo departamental"]],
  order: "nombre",
});

// ----------------------------------------------------------------- colegiados
const HAB = "IFNULL(eh.estado_habilidad,'INHABIL')";
const SITUACION = `IF(c.reg_cip IS NULL,'EN TRAMITE',${HAB})`;
const FROM = `FROM colegiado c
  JOIN sede s ON s.id_sede=c.id_sede
  JOIN especialidad e ON e.id_especialidad=c.id_especialidad
  JOIN capitulo cap ON cap.id_capitulo=c.id_capitulo
  JOIN universidad u ON u.id_universidad=c.id_universidad
  LEFT JOIN v_estado_habilidad eh ON eh.id_colegiado=c.id_colegiado`;

const OPT_SEDE = "SELECT id_sede, nombre FROM sede ORDER BY nombre";
const OPT_ESP = "SELECT id_especialidad, nombre FROM especialidad ORDER BY nombre";
const OPT_CAP = "SELECT id_capitulo, nombre FROM capitulo ORDER BY nombre";
const OPT_UNI = "SELECT id_universidad, nombre FROM universidad ORDER BY nombre";
const TIPOS_MIEMBRO = ["ORDINARIO", "VITALICIO", "TEMPORAL", "FALLECIDO"];

const FILTROS = [
  {
    name: "q", label: "Buscar (apellidos, nombres, DNI, N° CIP)", like: true, wide: true,
    sql: "(CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ? OR c.dni LIKE ? OR c.reg_cip LIKE ?)",
  },
  { name: "id_sede", label: "Sede", type: "select", options: OPT_SEDE, sql: "c.id_sede=?" },
  { name: "id_especialidad", label: "Especialidad", type: "select", options: OPT_ESP, sql: "c.id_especialidad=?" },
  { name: "id_capitulo", label: "Capítulo", type: "select", options: OPT_CAP, sql: "c.id_capitulo=?" },
  { name: "id_universidad", label: "Universidad", type: "select", options: OPT_UNI, sql: "c.id_universidad=?" },
  { name: "tipo_miembro", label: "Tipo de miembro", type: "select", options: TIPOS_MIEMBRO, sql: "c.tipo_miembro=?" },
  {
    name: "situacion", label: "Situación", type: "select",
    options: [["HABIL", "Hábil"], ["INHABIL", "Inhábil"], ["TRAMITE", "En trámite de colegiatura"]],
    sql: null,
  },
];

function hookSituacion(w, args) {
  const s = String(args.situacion || "").trim();
  if (s === "TRAMITE") {
    w.add("c.reg_cip IS NULL");
  } else if (s === "HABIL" || s === "INHABIL") {
    w.add(`c.reg_cip IS NOT NULL AND ${HAB}=?`, s);
  }
}

const FIELDS = [
  { type: "section", label: "Datos del procedimiento de colegiación", name: "_s1" },
  { name: "reg_cip", label: "N° de registro CIP", maxlength: 10, help: "Déjelo vacío si la colegiatura está en trámite." },
  { name: "tipo_miembro", label: "Tipo de miembro", type: "select", required: true, options: TIPOS_MIEMBRO },
  { name: "id_sede", label: "Sede / comité", type: "select", required: true, options: OPT_SEDE },
  { name: "fecha_incorporacion", label: "Fecha de incorporación", type: "date" },
  { type: "section", label: "Datos generales de la persona", name: "_s2" },
  { name: "ap_paterno", label: "Primer apellido", required: true, maxlength: 50 },
  { name: "ap_materno", label: "Segundo apellido", required: true, maxlength: 50 },
  { name: "ap_casada", label: "Apellido de casada", maxlength: 50 },
  { name: "nombres", label: "Nombres", required: true, maxlength: 80 },
  { name: "dni", label: "DNI", required: true, maxlength: 12 },
  { name: "ruc", label: "RUC", maxlength: 11 },
  { name: "sexo", label: "Género", type: "select", required: true, options: [["M", "Masculino"], ["F", "Femenino"]] },
  {
    name: "estado_civil", label: "Estado civil", type: "select", required: true,
    options: ["SOLTERO", "CASADO", "VIUDO", "DIVORCIADO", "CONVIVIENTE"],
  },
  { name: "nacionalidad", label: "Nacionalidad", required: true, maxlength: 30 },
  { name: "fecha_nacimiento", label: "Fecha de nacimiento", type: "date", required: true },
  { name: "lugar_nacimiento", label: "Lugar de nacimiento (distrito, provincia, departamento)", maxlength: 150 },
  { name: "telefono_fijo", label: "Teléfono fijo", maxlength: 15 },
  { name: "celular", label: "Celular", maxlength: 15 },
  { name: "correo", label: "Correo electrónico", type: "email", maxlength: 100 },
  { type: "section", label: "Dirección de residencia", name: "_s3" },
  { name: "direccion", label: "Dirección", maxlength: 150, wide: true },
  { name: "distrito", label: "Distrito", maxlength: 50 },
  { name: "provincia", label: "Provincia", maxlength: 50 },
  { name: "departamento", label: "Departamento", maxlength: 50 },
  { type: "section", label: "Datos académicos", name: "_s4" },
  { name: "id_universidad", label: "Universidad que otorgó el título", type: "select", required: true, options: OPT_UNI },
  { name: "nro_resolucion", label: "N° de resolución / registro SUNEDU", maxlength: 40 },
  { name: "fecha_egreso", label: "Fecha de egreso", type: "date" },
  { name: "fecha_titulo", label: "Fecha del título", type: "date" },
  { name: "forma_titulo", label: "Forma de obtención del título", type: "select", options: ["TESIS", "INFORME", "MONOGRAFIA", "OTRO"] },
  { name: "trabajo_titulo", label: "Nombre del informe / monografía / tesis", maxlength: 200, wide: true },
  { name: "id_capitulo", label: "Capítulo", type: "select", required: true, options: OPT_CAP },
  { name: "id_especialidad", label: "Especialidad", type: "select", required: true, options: OPT_ESP },
  { name: "foto", label: "Fotografía (JPG/PNG)", type: "file", accept: ".jpg,.jpeg,.png" },
];

function colBefore(d) {
  if (d.reg_cip && !/^\d{1,10}$/.test(d.reg_cip)) {
    throw new Error("El N° de registro CIP debe contener solo dígitos.");
  }
}

async function subirFoto(id, file) {
  const ruta = saveUpload(file, "fotos", ALLOWED_IMG);
  await execute("UPDATE colegiado SET foto_ruta=? WHERE id_colegiado=?", [ruta, id]);
  await audit("MODIFICAR", "colegiado", id, "Fotografía actualizada");
}

new Recurso({
  key: "colegiado",
  title: "Colegiados",
  singular: "Colegiado",
  modulo: "COLEGIADOS",
  table: "colegiado",
  pk: "id_colegiado",
  fields: FIELDS,
  columns: [
    ["reg_cip", "N° CIP"], ["colegiado", "Apellidos y nombres"], ["dni", "DNI"],
    ["sede", "Sede"], ["especialidad", "Especialidad"], ["capitulo", "Capítulo"],
    ["tipo_miembro", "Tipo"], ["celular", "Celular"], ["situacion", "Situación", "badge"],
  ],
  select: `SELECT c.id_colegiado, c.reg_cip, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, c.dni,
    s.nombre AS sede, e.nombre AS especialidad, cap.nombre AS capitulo, c.tipo_miembro, c.celular,
    ${SITUACION} AS situacion ${FROM} {where}`,
  order: "c.ap_paterno, c.ap_materno, c.nombres",
  filters: FILTROS,
  where_hook: hookSituacion,
  before_save: colBefore,
  uploads: { foto: subirFoto },
  new_label: "Nuevo colegiado",
  row_actions: [{ name: "ficha", label: "Ficha", kind: "nav", link: "colegiado/{id}" }],
  defaults: { nacionalidad: "PERUANA", tipo_miembro: "ORDINARIO" },
});

API.get("/colegiados/selector", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "VER");
  res.json({ items: await colegiadosLista() });
}));

async function getCol(id) {
  const c = await query(
    `SELECT c.*, s.nombre AS sede, e.nombre AS especialidad, cap.nombre AS capitulo, u.nombre AS universidad,
      ${HAB} AS habilidad, eh.fecha_acto AS hab_fecha, eh.motivo AS hab_motivo, ${SITUACION} AS situacion
      ${FROM} WHERE c.id_colegiado=?`,
    [id],
    true
  );
  if (!c) throw new ApiError("Colegiado no encontrado.", 404);
  return c;
}

API.get("/colegiados/:id(\\d+)/ficha", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "VER");
  const id = parseInt(req.params.id, 10);
  const c = await getCol(id);
  const hist = await query(
    "SELECT ch.*, u.nombre AS usuario FROM cambio_habilidad ch JOIN usuario u ON u.id_usuario=ch.id_usuario " +
    "WHERE ch.id_colegiado=? ORDER BY ch.id_cambio DESC",
    [id]
  );
  const fam = await query(
    "SELECT * FROM familiar WHERE id_colegiado=? ORDER BY FIELD(parentesco,'CONYUGE','HIJO','PADRE','MADRE','HERMANO','OTRO'), id_familiar",
    [id]
  );
  const tras = await query(
    "SELECT t.*, cd.nombre AS cd FROM traslado t JOIN consejo_departamental cd ON cd.id_cd=t.id_cd " +
    "WHERE t.id_colegiado=? ORDER BY t.fecha_traslado DESC",
    [id]
  );
  const deudas = await query(
    "SELECT d.*, cp.nombre AS concepto, GREATEST(DATEDIFF(CURDATE(), d.fecha_vencimiento),0) AS dias_atraso " +
    "FROM deuda d JOIN concepto_pago cp ON cp.id_concepto=d.id_concepto " +
    "WHERE d.id_colegiado=? AND d.estado='PENDIENTE' ORDER BY d.fecha_vencimiento",
    [id]
  );
  const pagos = await query(
    "SELECT m.fecha, m.detalle, tc.nombre AS comprobante, m.nro_comprobante, m.forma_pago, m.monto, m.estado " +
    "FROM movimiento_caja m JOIN tipo_comprobante tc ON tc.id_tipo_comprobante=m.id_tipo_comprobante " +
    "WHERE m.id_colegiado=? AND m.tipo_operacion='INGRESO' ORDER BY m.fecha DESC LIMIT 100",
    [id]
  );

  const total = deudas.reduce((s, d) => s + Number(d.importe || 0), 0);
  const vencido = deudas.reduce((s, d) => s + (d.dias_atraso > 0 ? Number(d.importe || 0) : 0), 0);
  const benef = fam.reduce((s, f) => s + (f.es_beneficiario ? Number(f.porcentaje || 0) : 0), 0);
  delete c.clave_hash;

  res.json({
    colegiado: c,
    historial: hist,
    familiares: fam,
    traslados: tras,
    deudas,
    pagos,
    resumen: { total, vencido, pendientes: deudas.length, beneficiarios: benef },
    catalogos: {
      comprobantes: await query("SELECT id_tipo_comprobante AS id, nombre FROM tipo_comprobante ORDER BY nombre"),
      conceptos: await query("SELECT id_concepto AS id, nombre, importe_ref FROM concepto_pago ORDER BY nombre"),
      consejos: await query("SELECT id_cd AS id, nombre FROM consejo_departamental ORDER BY nombre"),
    },
    permisos: {
      modificar: can("COLEGIADOS", "MODIFICAR"),
      eliminar: can("COLEGIADOS", "ELIMINAR"),
      cobrar: can("CAJA", "CREAR"),
      anular_deuda: can("CAJA", "ANULAR"),
    },
  });
}));

API.post("/colegiados/:id(\\d+)/habilidad", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const f = req.body || {};
  await call("sp_cambiar_habilidad", [
    id,
    f.accion || null,
    f.motivo || null,
    f.fecha_acto || todayIso(),
    getUser().id_usuario,
    f.observacion || null,
  ]);
  await audit(f.accion || "HABILIDAD", "colegiado", id, `Motivo ${f.motivo}`);
  res.json({ ok: true, mensaje: "Se registró el cambio de habilidad." });
}));

API.post("/colegiados/:id(\\d+)/aprobar", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const c = await getCol(id);
  if (c.reg_cip) throw new ApiError("El colegiado ya tiene N° de registro.");
  const maxNro = await scalar("SELECT MAX(CAST(reg_cip AS UNSIGNED)) FROM colegiado", [], 100000);
  const nro = Number(maxNro) + 1;
  await execute(
    "UPDATE colegiado SET reg_cip=?, fecha_incorporacion=IFNULL(fecha_incorporacion, CURDATE()) WHERE id_colegiado=?",
    [String(nro), id]
  );
  await audit("APROBAR", "colegiado", id, `Colegiatura aprobada: CIP ${nro}`);
  res.json({ ok: true, mensaje: `Colegiatura aprobada. N° de registro CIP asignado: ${nro}.` });
}));

API.post("/colegiados/:id(\\d+)/familiares", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const f = req.body || {};
  const benef = f.es_beneficiario ? 1 : 0;
  let pct = String(f.porcentaje ?? "").trim() || null;
  const nombre = String(f.nombre || "").trim();
  if (!nombre) throw new ApiError("Ingrese el nombre del familiar.");

  if (benef) {
    if (pct === null) throw new ApiError("Indique el porcentaje del beneficiario.");
    const actual = Number(await scalar(
      "SELECT SUM(porcentaje) FROM familiar WHERE id_colegiado=? AND es_beneficiario=1",
      [id],
      0
    ));
    if (actual + Number(pct) > 100.0001) {
      throw new ApiError(`La suma de porcentajes de beneficiarios superaría 100% (actual ${actual}%).`);
    }
  } else {
    pct = null;
  }

  await execute(
    "INSERT INTO familiar(id_colegiado,parentesco,nombre,sexo,fecha_nacimiento,dni,es_beneficiario,porcentaje) VALUES (?,?,?,?,?,?,?,?)",
    [id, f.parentesco, nombre, f.sexo, f.fecha_nacimiento || null, f.dni || null, benef, pct]
  );
  await audit("CREAR", "familiar", id, `${f.parentesco}: ${nombre.slice(0, 60)}`);
  res.json({ ok: true, mensaje: "Familiar agregado." });
}));

API.delete("/colegiados/familiares/:fid(\\d+)", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const fid = parseInt(req.params.fid, 10);
  await execute("DELETE FROM familiar WHERE id_familiar=?", [fid]);
  await audit("ELIMINAR", "familiar", fid, "Familiar eliminado");
  res.json({ ok: true, mensaje: "Familiar eliminado." });
}));

API.post("/colegiados/:id(\\d+)/traslados", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const f = req.body || {};
  await execute(
    "INSERT INTO traslado(id_colegiado,tipo,id_cd,fecha_traslado,observacion) VALUES (?,?,?,?,?)",
    [id, f.tipo, f.id_cd, f.fecha_traslado, f.observacion || null]
  );
  await audit("CREAR", "traslado", id, `Traslado ${f.tipo}`);
  res.json({ ok: true, mensaje: "Traslado registrado en el historial." });
}));

API.delete("/colegiados/traslados/:tid(\\d+)", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "MODIFICAR");
  const tid = parseInt(req.params.tid, 10);
  await execute("DELETE FROM traslado WHERE id_traslado=?", [tid]);
  await audit("ELIMINAR", "traslado", tid, "Traslado eliminado");
  res.json({ ok: true, mensaje: "Traslado eliminado." });
}));

API.post("/colegiados/:id(\\d+)/deudas", asyncHandler(async (req, res) => {
  need("CAJA", "CREAR");
  const id = parseInt(req.params.id, 10);
  const f = req.body || {};
  const periodo = String(f.periodo || "").trim() || null;
  if (periodo && !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) {
    throw new ApiError("El periodo debe tener el formato AAAA-MM (ej. 2026-05).");
  }
  const importe = f.importe || await scalar("SELECT importe_ref FROM concepto_pago WHERE id_concepto=?", [f.id_concepto]);
  const did = await execute(
    "INSERT INTO deuda(id_colegiado,id_concepto,periodo,fecha_vencimiento,importe) VALUES (?,?,?,?,?)",
    [id, f.id_concepto, periodo, f.fecha_vencimiento, importe]
  );
  await audit("CREAR", "deuda", did, `Deuda registrada S/ ${importe}`);
  res.json({ ok: true, mensaje: "Deuda registrada." });
}));

API.post("/colegiados/deudas/:did(\\d+)/pagar", asyncHandler(async (req, res) => {
  need("CAJA", "CREAR");
  const did = parseInt(req.params.did, 10);
  const f = req.body || {};
  const nro = String(f.nro_comprobante || "").trim();
  if (!nro) throw new ApiError("Ingrese el N° de comprobante de pago.");
  await call("sp_registrar_pago_deuda", [
    did,
    f.id_tipo_comprobante,
    nro,
    f.forma_pago || "EFECTIVO",
    getUser().id_usuario,
  ]);
  await audit("PAGO", "deuda", did, `Pago con comprobante ${nro}`);
  res.json({ ok: true, mensaje: "Pago registrado en caja y deuda cancelada." });
}));

API.post("/colegiados/deudas/:did(\\d+)/anular", asyncHandler(async (req, res) => {
  need("CAJA", "ANULAR");
  const did = parseInt(req.params.did, 10);
  if (await executeRc("UPDATE deuda SET estado='ANULADA' WHERE id_deuda=? AND estado='PENDIENTE'", [did])) {
    await audit("ANULAR", "deuda", did, "Deuda anulada");
  }
  res.json({ ok: true, mensaje: "Deuda anulada." });
}));

async function generarCuotas(d) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(d.periodo)) {
    throw new Error("El periodo debe tener el formato AAAA-MM.");
  }
  const imp = d.importe || await scalar("SELECT importe_ref FROM concepto_pago WHERE id_concepto=?", [d.id_concepto]);
  const n = await executeRc(
    "INSERT INTO deuda(id_colegiado,id_concepto,periodo,fecha_vencimiento,importe) " +
    "SELECT c.id_colegiado,?,?,?,? FROM colegiado c WHERE c.reg_cip IS NOT NULL AND c.tipo_miembro IN ('ORDINARIO','TEMPORAL') " +
    "AND NOT EXISTS (SELECT 1 FROM deuda x WHERE x.id_colegiado=c.id_colegiado AND x.id_concepto=? AND x.periodo=? AND x.estado<>'ANULADA')",
    [d.id_concepto, d.periodo, d.fecha_vencimiento, imp, d.id_concepto, d.periodo]
  );
  await audit("GENERAR", "deuda", 0, `Cuotas ${d.periodo}: ${n} deudas`);
  return `Se generaron ${n} cuota(s) del periodo ${d.periodo}.`;
}

new Proceso(
  "generar_cuotas",
  "Generar cuotas del periodo",
  "CAJA",
  "CREAR",
  [
    {
      name: "id_concepto", label: "Concepto (cuota)", type: "select", required: true,
      options: "SELECT id_concepto, CONCAT(nombre,' · S/ ',importe_ref) FROM concepto_pago WHERE tipo='CUOTA' ORDER BY nombre",
    },
    { name: "periodo", label: "Periodo (AAAA-MM)", required: true, maxlength: 7, placeholder: "2026-05" },
    { name: "fecha_vencimiento", label: "Fecha de vencimiento", type: "date", required: true },
    { name: "importe", label: "Importe (S/) — vacío = importe de referencia", type: "number" },
  ],
  generarCuotas,
  {
    submit: "Generar cuotas",
    intro:
      "Genera la cuota del periodo a todos los colegiados con registro ORDINARIO o TEMPORAL (vitalicios y fallecidos no se incluyen). No duplica cuotas ya generadas para ese periodo.",
  }
);

// ----------------------------------------------------------------- impresiones de colegiados
API.get("/colegiados/:id(\\d+)/doc/:tipo", asyncHandler(async (req, res) => {
  need("COLEGIADOS", "VER");
  const id = parseInt(req.params.id, 10);
  const tipo = req.params.tipo;
  const c = await getCol(id);
  const foto = c.foto_ruta ? path.join(config.UPLOAD_DIR, c.foto_ruta) : null;

  if (tipo === "fur-c") {
    const fam = await query("SELECT * FROM familiar WHERE id_colegiado=? ORDER BY id_familiar", [id]);
    const buf = await documentos.furC(c, fam, config, foto);
    return pdfInline(res, buf, `FUR-C_${c.dni}.pdf`);
  }
  if (tipo === "carnet") {
    const buf = await documentos.carnet(c, config, foto);
    return pdfInline(res, buf, `carnet_${c.dni}.pdf`);
  }
  if (tipo === "constancia-tramite") {
    if (c.reg_cip) {
      throw new ApiError("El colegiado ya tiene N° de registro: la constancia de trámite aplica solo a colegiaturas en trámite.");
    }
    const buf = await documentos.constanciaTramite(c, config);
    return pdfInline(res, buf, `constancia_tramite_${c.dni}.pdf`);
  }
  if (tipo === "no-adeudo") {
    if (!c.reg_cip) {
      throw new ApiError("La constancia de no adeudo requiere un colegiado con N° de registro.");
    }
    const n = Number(await scalar("SELECT COUNT(*) FROM deuda WHERE id_colegiado=? AND estado='PENDIENTE'", [id], 0));
    if (n) {
      throw new ApiError(`No se puede emitir: el colegiado registra ${n} deuda(s) pendiente(s).`);
    }
    await audit("IMPRIMIR", "colegiado", id, "Constancia de no adeudo");
    const buf = await documentos.constanciaNoAdeudo(c, config);
    return pdfInline(res, buf, `no_adeudo_${c.dni}.pdf`);
  }
  throw new ApiError("Documento no disponible.", 404);
}));

// ----------------------------------------------------------------- certificados de habilidad
const CERT_FILTROS = [
  {
    name: "q", label: "Colegiado (apellidos, nombres, DNI, N° CIP)", like: true, wide: true,
    sql: "(CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ? OR c.dni LIKE ? OR c.reg_cip LIKE ?)",
  },
  { name: "emi_desde", label: "Emitido desde", type: "date", sql: "ce.fecha_emision>=?" },
  { name: "emi_hasta", label: "Emitido hasta", type: "date", sql: "ce.fecha_emision<=?" },
  { name: "vig_desde", label: "Vigente desde", type: "date", sql: "ce.vigencia_hasta>=?" },
  { name: "vig_hasta", label: "Vigente hasta", type: "date", sql: "ce.vigencia_hasta<=?" },
  { name: "id_especialidad", label: "Especialidad", type: "select", options: OPT_ESP, sql: "c.id_especialidad=?" },
  { name: "id_sede", label: "Sede", type: "select", options: OPT_SEDE, sql: "c.id_sede=?" },
  { name: "tipo", label: "Tipo de certificado", type: "select", options: ["A", "B", "C"], sql: "ce.tipo=?" },
  { name: "estado", label: "Estado", type: "select", options: [["EMITIDO", "Emitidos"], ["ANULADO", "Anulados"]], sql: "ce.estado=?" },
];

const CERT_FIELDS = [
  { name: "id_colegiado", label: "Colegiado (debe estar hábil)", type: "colpick", required: true, wide: true },
  { name: "tipo", label: "Tipo de certificado", type: "select", required: true, options: ["A", "B", "C"] },
  { name: "asunto", label: "Asunto", required: true, maxlength: 200, wide: true },
  { name: "entidad_propietario", label: "Entidad o propietario", required: true, maxlength: 150, wide: true },
  { name: "lugar", label: "Lugar", required: true, maxlength: 150, wide: true },
  {
    name: "id_tipo_comprobante", label: "Tipo de comprobante de pago", type: "select", required: true,
    options: "SELECT id_tipo_comprobante, nombre FROM tipo_comprobante ORDER BY nombre",
  },
  { name: "nro_comprobante", label: "N° de comprobante de pago", required: true, maxlength: 20 },
  { name: "forma_pago", label: "Forma de pago", type: "select", required: true, options: ["EFECTIVO", "DEPOSITO", "TRANSFERENCIA", "CHEQUE"] },
  { name: "importe", label: "Importe cancelado (S/)", type: "number", required: true, min: 0.01 },
];

async function emitirCert(body) {
  const { data: d, errors } = await readBody(CERT_FIELDS, body);
  if (errors.length) throw new ApiError(errors.join(" "));
  await call("sp_emitir_certificado", [
    d.id_colegiado, d.tipo, d.asunto, d.entidad_propietario, d.lugar,
    d.id_tipo_comprobante, d.nro_comprobante, d.forma_pago, d.importe, getUser().id_usuario,
  ]);
  const r = await query(
    "SELECT id_certificado, tipo, numero FROM certificado WHERE id_colegiado=? ORDER BY id_certificado DESC LIMIT 1",
    [d.id_colegiado],
    true
  );
  await audit("EMITIR", "certificado", r.id_certificado, `Certificado ${r.tipo}-${r.numero}`);
  const nro = `${r.tipo}-${String(parseInt(r.numero, 10)).padStart(7, "0")}`;
  return { id: r.id_certificado, mensaje: `Certificado ${nro} emitido (vigencia de 3 meses).` };
}

async function anularCert(id, body) {
  const obs = String(body?.obs || "").trim();
  if (!obs) throw new ApiError("Indique el motivo de la anulación.");
  if (await executeRc(
    "UPDATE certificado SET estado='ANULADO', observacion=? WHERE id_certificado=? AND estado='EMITIDO'",
    [obs.slice(0, 200), id]
  )) {
    await audit("ANULAR", "certificado", id, obs);
  }
  return "Certificado anulado.";
}

function certTotales(rows) {
  const ok = rows.filter((r) => r.estado === "EMITIDO");
  const sum = ok.reduce((acc, r) => acc + Number(r.importe || 0), 0);
  return [
    ["Emitidos", ok.length],
    ["Anulados", rows.length - ok.length],
    ["Importe de emitidos (S/)", money(sum)],
  ];
}

async function certDefaults() {
  const ref = await scalar("SELECT importe_ref FROM concepto_pago WHERE tipo='CERTIFICADO' ORDER BY id_concepto LIMIT 1");
  return { importe: ref, forma_pago: "EFECTIVO", lugar: "Moquegua" };
}

new Recurso({
  key: "certificado",
  title: "Certificados de habilidad",
  singular: "Certificado",
  modulo: "CERTIFICADOS",
  pk: "id_certificado",
  fields: CERT_FIELDS,
  columns: [
    ["fecha_emision", "Fecha de emisión"], ["nro", "N° certificado"], ["colegiado", "Apellidos y nombres"],
    ["especialidad", "Especialidad"], ["comprobante", "Comprobante de pago"], ["nro_comprobante", "N° comprobante"],
    ["importe", "Importe cancelado (S/)", "money"], ["vigencia_hasta", "Vigente hasta"],
    ["estado", "Observaciones", "badge"], ["observacion", "Detalle"],
  ],
  select: `SELECT ce.id_certificado, ce.fecha_emision, CONCAT(ce.tipo,'-',LPAD(ce.numero,7,'0')) AS nro,
    CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, e.nombre AS especialidad, tc.nombre AS comprobante,
    m.nro_comprobante, m.monto AS importe, ce.vigencia_hasta, ce.estado, ce.observacion
    FROM certificado ce JOIN colegiado c ON c.id_colegiado=ce.id_colegiado
    JOIN especialidad e ON e.id_especialidad=c.id_especialidad JOIN movimiento_caja m ON m.id_movimiento=ce.id_movimiento
    JOIN tipo_comprobante tc ON tc.id_tipo_comprobante=m.id_tipo_comprobante {where}`,
  order: "ce.fecha_emision DESC, ce.id_certificado DESC",
  filters: CERT_FILTROS,
  can_edit: false,
  can_delete: false,
  custom_create: emitirCert,
  new_label: "Emitir certificado",
  totals: certTotales,
  defaults: certDefaults,
  intro:
    "Se emite solo a colegiados hábiles del CIP CD Moquegua. El pago queda registrado automáticamente en Caja y el certificado tiene una vigencia de 3 meses.",
  row_actions: [
    { name: "imprimir", label: "Imprimir", kind: "pdf", pdf: "certificados/{id}/pdf" },
    {
      name: "anular", label: "Anular", kind: "post", cls: "danger", perm: ["CERTIFICADOS", "ANULAR"],
      prompt: "Motivo de la anulación", handler: anularCert, when: (r) => r.estado === "EMITIDO",
    },
  ],
});

API.get("/certificados/:id(\\d+)/pdf", asyncHandler(async (req, res) => {
  need("CERTIFICADOS", "VER");
  const id = parseInt(req.params.id, 10);
  const c = await query(
    `SELECT ce.*, c.reg_cip, c.ap_paterno, c.ap_materno, c.nombres, c.fecha_incorporacion,
      e.nombre AS especialidad, s.nombre AS sede_nombre
      FROM certificado ce JOIN colegiado c ON c.id_colegiado=ce.id_colegiado
      JOIN especialidad e ON e.id_especialidad=c.id_especialidad JOIN sede s ON s.id_sede=c.id_sede
      WHERE ce.id_certificado=?`,
    [id],
    true
  );
  if (!c) throw new ApiError("Certificado no encontrado.", 404);
  const hostUrl = `${req.protocol}://${req.get("host")}/`;
  const url = `${hostUrl}#/verificar/${c.tipo}/${c.numero}`;
  await audit("IMPRIMIR", "certificado", id, `${c.tipo}-${c.numero}`);
  const buf = await documentos.certificado(c, config, url);
  const nro = `${c.tipo}-${String(parseInt(c.numero, 10)).padStart(7, "0")}`;
  return pdfInline(res, buf, `certificado_${nro}.pdf`);
}));

API.get("/publico/certificados/:tipo/:numero(\\d+)", asyncHandler(async (req, res) => {
  const tipo = String(req.params.tipo || "").toUpperCase();
  const numero = parseInt(req.params.numero, 10);
  const c = await query(
    `SELECT ce.tipo, ce.numero, ce.estado, ce.fecha_emision, ce.vigencia_hasta, ce.asunto, ce.entidad_propietario,
      c.ap_paterno, c.ap_materno, c.nombres, c.reg_cip, e.nombre AS especialidad,
      IFNULL(eh.estado_habilidad,'INHABIL') AS habilidad
      FROM certificado ce JOIN colegiado c ON c.id_colegiado=ce.id_colegiado
      JOIN especialidad e ON e.id_especialidad=c.id_especialidad
      LEFT JOIN v_estado_habilidad eh ON eh.id_colegiado=c.id_colegiado
      WHERE ce.tipo=? AND ce.numero=?`,
    [tipo, numero],
    true
  );
  if (!c) return res.json({ encontrado: false });
  const vigente = c.estado === "EMITIDO" && c.vigencia_hasta >= todayIso();
  return res.json({ encontrado: true, vigente, certificado: c });
}));

module.exports = {
  FILTROS,
  FROM,
  SITUACION,
  HAB,
  hookSituacion,
};
