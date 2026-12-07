"use strict";
/** Módulo de negocio · Consultas y reportes (vistas del esquema) y panel principal. */
const { query, scalar } = require("../datos/conexion");
const {
  FILTROS: FILTROS_COL, FROM, SITUACION, hookSituacion,
} = require("./colegiados");
const { API, Recurso, asyncHandler } = require("./nucleo");
const { applyFilters, money } = require("./util");

const SEX = [["M", "Masculino"], ["F", "Femenino"]];
const NOLIM = { can_create: false, can_edit: false, can_delete: false };
const M = "REPORTES";

// ----------------------------------------------------------------- panel principal
API.get("/dashboard", asyncHandler(async (req, res) => {
  const k = {
    colegiados: await scalar("SELECT COUNT(*) FROM v_padron_general WHERE tipo_miembro<>'FALLECIDO'", [], 0),
    habiles: await scalar("SELECT COUNT(*) FROM v_colegiados_habilitados", [], 0),
    inhabiles: await scalar("SELECT COUNT(*) FROM v_colegiados_no_habilitados", [], 0),
    tramite: await scalar("SELECT COUNT(*) FROM colegiado WHERE reg_cip IS NULL", [], 0),
    ing_mes: await scalar(
      "SELECT SUM(monto) FROM movimiento_caja WHERE tipo_operacion='INGRESO' AND estado='VALIDO' AND YEAR(fecha)=YEAR(CURDATE()) AND MONTH(fecha)=MONTH(CURDATE())",
      [],
      0
    ),
    gas_mes: await scalar(
      "SELECT SUM(monto) FROM movimiento_caja WHERE tipo_operacion='GASTO' AND estado='VALIDO' AND YEAR(fecha)=YEAR(CURDATE()) AND MONTH(fecha)=MONTH(CURDATE())",
      [],
      0
    ),
    deuda: await scalar("SELECT SUM(importe) FROM deuda WHERE estado='PENDIENTE'", [], 0),
    cert_mes: await scalar(
      "SELECT COUNT(*) FROM certificado WHERE estado='EMITIDO' AND YEAR(fecha_emision)=YEAR(CURDATE()) AND MONTH(fecha_emision)=MONTH(CURDATE())",
      [],
      0
    ),
    exp_pend: await scalar(
      "SELECT COUNT(*) FROM v_expedientes_seguimiento WHERE ultima_accion NOT IN ('Finalizado','Rechazado')",
      [],
      0
    ),
    prestados: await scalar("SELECT COUNT(*) FROM prestamo WHERE estado='PRESTADO'", [], 0),
  };
  const exps = await query(
    "SELECT e.id_expediente AS id, v.nro_expediente, v.asunto, v.prioridad, v.oficina_actual, v.ultima_accion " +
    "FROM v_expedientes_seguimiento v JOIN expediente e ON e.nro_expediente=v.nro_expediente " +
    "WHERE v.ultima_accion NOT IN ('Finalizado','Rechazado') ORDER BY v.fecha_hora DESC LIMIT 6"
  );
  const movs = await query("SELECT fecha, tipo_operacion, detalle, monto, estado FROM movimiento_caja ORDER BY fecha DESC LIMIT 6");
  res.json({ kpi: k, expedientes: exps, movimientos: movs });
}));

// ----------------------------------------------------------------- colegiados: filtros combinados y columnas a elegir
const COLS = {
  reg_cip: ["c.reg_cip", "N° CIP"],
  apellidos: ["CONCAT(c.ap_paterno,' ',c.ap_materno)", "Apellidos"],
  nombres: ["c.nombres", "Nombres"],
  dni: ["c.dni", "DNI"],
  ruc: ["c.ruc", "RUC"],
  sexo: ["c.sexo", "Sexo"],
  estado_civil: ["c.estado_civil", "Estado civil"],
  fecha_nacimiento: ["c.fecha_nacimiento", "Fecha nac."],
  edad: ["TIMESTAMPDIFF(YEAR,c.fecha_nacimiento,CURDATE())", "Edad"],
  celular: ["c.celular", "Celular"],
  telefono_fijo: ["c.telefono_fijo", "Tel. fijo"],
  correo: ["c.correo", "Correo"],
  direccion: ["c.direccion", "Dirección"],
  distrito: ["c.distrito", "Distrito"],
  sede: ["s.nombre", "Sede"],
  especialidad: ["e.nombre", "Especialidad"],
  capitulo: ["cap.nombre", "Capítulo"],
  universidad: ["u.nombre", "Universidad"],
  tipo_miembro: ["c.tipo_miembro", "Tipo de miembro"],
  habilidad: [SITUACION, "Situación"],
  fecha_incorporacion: ["c.fecha_incorporacion", "Incorporación"],
};
const DEFAULT_COLS = ["reg_cip", "apellidos", "nombres", "dni", "celular", "correo", "especialidad", "habilidad"];

const REP_COL_FILTROS = [
  ...FILTROS_COL,
  { name: "inc_desde", label: "Incorporado desde", type: "date", sql: "c.fecha_incorporacion>=?" },
  { name: "inc_hasta", label: "Incorporado hasta", type: "date", sql: "c.fecha_incorporacion<=?" },
  {
    name: "orden", label: "Ordenar primero por", type: "select",
    options: [["sede", "Sede"], ["especialidad", "Especialidad"]], sql: null,
  },
  {
    name: "cols", label: "Datos a incluir en el reporte", type: "checkgroup",
    options: Object.entries(COLS).map(([k, v]) => [k, v[1]]),
  },
];

async function repColegiados(a) {
  const reqCols = a.cols ? (Array.isArray(a.cols) ? a.cols : [a.cols]) : DEFAULT_COLS;
  let sel = Object.keys(COLS).filter((k) => reqCols.includes(k));
  if (!sel.length) sel = DEFAULT_COLS;

  const w = applyFilters(REP_COL_FILTROS, a);
  hookSituacion(w, a);
  const orderPrefix = { sede: "s.nombre, ", especialidad: "e.nombre, " }[a.orden] || "";
  const lim = ["pdf", "xlsx"].includes(a.fmt) ? "" : " LIMIT 3000";
  const selSql = sel.map((k) => `${COLS[k][0]} AS ${k}`).join(", ");
  const rows = await query(
    `SELECT ${selSql} ${FROM} ${w.sql} ORDER BY ${orderPrefix}c.ap_paterno, c.ap_materno, c.nombres${lim}`,
    w.args
  );
  const colsDef = sel.map((k) => [k, COLS[k][1], k === "habilidad" ? "badge" : null]);
  return [colsDef, rows];
}

new Recurso({
  key: "rep_colegiados",
  title: "Reporte de colegiados",
  singular: "Colegiado",
  modulo: M,
  pk: "x",
  lister: repColegiados,
  filters: REP_COL_FILTROS,
  totals: (rows) => [["Colegiados en el reporte", rows.length]],
  ...NOLIM,
});

// ----------------------------------------------------------------- vistas del esquema
const EDAD_FILTROS = [
  { name: "edad_min", label: "Edad mínima", type: "number", step: "1", sql: "edad>=?" },
  { name: "edad_max", label: "Edad máxima", type: "number", step: "1", sql: "edad<=?" },
  { name: "nac_desde", label: "Nacido desde", type: "date", sql: "fecha_nacimiento>=?" },
  { name: "nac_hasta", label: "Nacido hasta", type: "date", sql: "fecha_nacimiento<=?" },
  {
    name: "mes", label: "Mes de nacimiento", type: "select", sql: "mes_nacimiento=?",
    options: [
      "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
      "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre",
    ].map((m, i) => [i + 1, m]),
  },
  { name: "anios_min", label: "Años de colegiado (mín.)", type: "number", step: "1", sql: "anios_colegiado>=?" },
  { name: "anios_max", label: "Años de colegiado (máx.)", type: "number", step: "1", sql: "anios_colegiado<=?" },
  { name: "tipo", label: "Tipo de miembro", type: "select", options: ["ORDINARIO", "VITALICIO", "TEMPORAL", "FALLECIDO"], sql: "tipo_miembro=?" },
];

new Recurso({
  key: "rep_edad",
  title: "Colegiados por edad, nacimiento y antigüedad",
  singular: "Colegiado",
  modulo: M,
  pk: "x",
  filters: EDAD_FILTROS,
  order: "colegiado",
  select: "SELECT * FROM v_colegiados_edad {where}",
  columns: [
    ["colegiado", "Colegiado"], ["fecha_nacimiento", "Fecha de nacimiento"],
    ["mes_nacimiento", "Mes", "int"], ["edad", "Edad", "int"],
    ["anios_colegiado", "Años de colegiado", "int"], ["tipo_miembro", "Tipo de miembro"],
  ],
  ...NOLIM,
});

new Recurso({
  key: "rep_hijos",
  title: "Hijos de colegiados",
  singular: "Hijo",
  modulo: M,
  pk: "x",
  order: "f.nombre",
  filters: [
    { name: "q", label: "Nombre del hijo", like: true, sql: "f.nombre LIKE ?" },
    { name: "sexo", label: "Sexo del hijo", type: "select", options: SEX, sql: "f.sexo=?" },
    { name: "nac_desde", label: "Nacido desde", type: "date", sql: "f.fecha_nacimiento>=?" },
    { name: "nac_hasta", label: "Nacido hasta", type: "date", sql: "f.fecha_nacimiento<=?" },
    { name: "edad_max", label: "Edad máxima del hijo", type: "number", step: "1", sql: "TIMESTAMPDIFF(YEAR,f.fecha_nacimiento,CURDATE())<=?" },
  ],
  select:
    "SELECT f.nombre AS hijo, f.fecha_nacimiento, TIMESTAMPDIFF(YEAR,f.fecha_nacimiento,CURDATE()) AS edad, f.sexo, " +
    "CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, c.reg_cip " +
    "FROM familiar f JOIN colegiado c ON c.id_colegiado=f.id_colegiado {where}",
  where_hook: (w) => w.add("f.parentesco='HIJO'"),
  columns: [
    ["hijo", "Nombre del hijo"], ["fecha_nacimiento", "Fecha de nacimiento"], ["edad", "Edad", "int"],
    ["sexo", "Sexo"], ["colegiado", "Colegiado (padre/madre)"], ["reg_cip", "N° CIP"],
  ],
  ...NOLIM,
});

new Recurso({
  key: "rep_conyuge",
  title: "Cónyuges de colegiados",
  singular: "Cónyuge",
  modulo: M,
  pk: "x",
  order: "f.nombre",
  filters: [
    { name: "q", label: "Nombre del cónyuge", like: true, sql: "f.nombre LIKE ?" },
    { name: "sexo", label: "Sexo del cónyuge", type: "select", options: SEX, sql: "f.sexo=?" },
  ],
  select:
    "SELECT f.nombre AS conyuge, f.sexo, f.fecha_nacimiento, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, c.reg_cip " +
    "FROM familiar f JOIN colegiado c ON c.id_colegiado=f.id_colegiado {where}",
  where_hook: (w) => w.add("f.parentesco='CONYUGE'"),
  columns: [
    ["conyuge", "Nombre del cónyuge"], ["sexo", "Sexo"], ["fecha_nacimiento", "Fecha de nacimiento"],
    ["colegiado", "Colegiado"], ["reg_cip", "N° CIP"],
  ],
  ...NOLIM,
});

new Recurso({
  key: "rep_beneficiarios",
  title: "Beneficiarios según carta declaratoria",
  singular: "Beneficiario",
  modulo: M,
  pk: "x",
  order: "colegiado, f.porcentaje DESC",
  filters: [
    {
      name: "q", label: "Colegiado o beneficiario", like: true,
      sql: "(f.nombre LIKE ? OR CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ?)",
    },
  ],
  select:
    "SELECT CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, c.reg_cip, f.parentesco, f.nombre AS beneficiario, f.porcentaje " +
    "FROM familiar f JOIN colegiado c ON c.id_colegiado=f.id_colegiado {where}",
  where_hook: (w) => w.add("f.es_beneficiario=1"),
  columns: [
    ["colegiado", "Colegiado"], ["reg_cip", "N° CIP"], ["parentesco", "Parentesco"],
    ["beneficiario", "Beneficiario"], ["porcentaje", "Porcentaje (%)", "money"],
  ],
  ...NOLIM,
});

new Recurso({
  key: "rep_traslados",
  title: "Traslados de colegiados",
  singular: "Traslado",
  modulo: M,
  pk: "x",
  order: "fecha_traslado DESC",
  select: "SELECT * FROM v_traslados {where}",
  filters: [
    { name: "tipo", label: "Movimiento", type: "select", options: [["LLEGADA", "Vinieron (llegada)"], ["SALIDA", "Se trasladaron (salida)"]], sql: "tipo=?" },
    { name: "desde", label: "Desde", type: "date", sql: "fecha_traslado>=?" },
    { name: "hasta", label: "Hasta", type: "date", sql: "fecha_traslado<=?" },
    { name: "q", label: "Colegiado", like: true, sql: "colegiado LIKE ?" },
  ],
  columns: [
    ["colegiado", "Colegiado"], ["tipo", "Movimiento"], ["consejo_departamental", "Consejo departamental"],
    ["fecha_traslado", "Fecha"], ["observacion", "Observación"],
  ],
  ...NOLIM,
});

new Recurso({
  key: "rep_deudores",
  title: "Deuda por colegiado",
  singular: "Deuda",
  modulo: M,
  pk: "x",
  order: "deuda_total DESC",
  select: "SELECT * FROM v_deuda_total {where}",
  columns: [
    ["colegiado", "Colegiado"],
    ["conceptos_pendientes", "Conceptos pendientes", "int"],
    ["deuda_total", "Deuda total (S/)", "money"],
  ],
  totals: (rows) => [["Deuda total (S/)", money(rows.reduce((s, r) => s + Number(r.deuda_total || 0), 0))]],
  ...NOLIM,
});

new Recurso({
  key: "rep_presupuesto",
  title: "Ejecución del presupuesto",
  singular: "Partida",
  modulo: M,
  pk: "x",
  order: "anio DESC, tipo, concepto",
  select: "SELECT * FROM v_presupuesto_ejecucion {where}",
  filters: [
    { name: "anio", label: "Año", type: "number", step: "1", sql: "anio=?" },
    { name: "tipo", label: "Tipo", type: "select", options: ["INGRESO", "GASTO"], sql: "tipo=?" },
  ],
  columns: [
    ["anio", "Año", "int"], ["tipo", "Tipo"], ["concepto", "Concepto"],
    ["monto_aprobado", "Aprobado (S/)", "money"], ["ejecutado", "Ejecutado (S/)", "money"], ["saldo", "Saldo (S/)", "money"],
  ],
  ...NOLIM,
});

// ----------------------------------------------------------------- estadísticas
const ESTAD = {
  especialidad: [
    "Estadística por especialidad", "Especialidad",
    "SELECT e.nombre AS etiqueta, COUNT(*) AS total FROM colegiado c JOIN especialidad e ON e.id_especialidad=c.id_especialidad WHERE c.reg_cip IS NOT NULL GROUP BY e.id_especialidad, e.nombre ORDER BY total DESC",
  ],
  capitulo: [
    "Estadística por capítulo", "Capítulo",
    "SELECT cap.nombre AS etiqueta, COUNT(*) AS total FROM colegiado c JOIN capitulo cap ON cap.id_capitulo=c.id_capitulo WHERE c.reg_cip IS NOT NULL GROUP BY cap.id_capitulo, cap.nombre ORDER BY total DESC",
  ],
  universidad: [
    "Estadística por universidad", "Universidad",
    "SELECT u.nombre AS etiqueta, COUNT(*) AS total FROM colegiado c JOIN universidad u ON u.id_universidad=c.id_universidad WHERE c.reg_cip IS NOT NULL GROUP BY u.id_universidad, u.nombre ORDER BY total DESC",
  ],
  tipo_miembro: [
    "Estadística por tipo de miembro", "Tipo de miembro",
    "SELECT tipo_miembro AS etiqueta, COUNT(*) AS total FROM colegiado WHERE reg_cip IS NOT NULL GROUP BY tipo_miembro ORDER BY total DESC",
  ],
  habilidad: [
    "Estadística por estado de habilidad", "Estado de habilidad",
    "SELECT estado_habilidad AS etiqueta, COUNT(*) AS total FROM v_padron_general WHERE tipo_miembro<>'FALLECIDO' GROUP BY estado_habilidad ORDER BY total DESC",
  ],
  sede: [
    "Padrón de colegiados por sede", "Sede",
    "SELECT s.nombre AS etiqueta, COUNT(*) AS total FROM colegiado c JOIN sede s ON s.id_sede=c.id_sede WHERE c.reg_cip IS NOT NULL GROUP BY s.id_sede, s.nombre ORDER BY total DESC",
  ],
};

function mkEstad(sql, label) {
  return async () => {
    const rows = await query(sql);
    const total = rows.reduce((s, r) => s + Number(r.total || 0), 0);
    for (const r of rows) {
      r.pct = total ? `${((Number(r.total) * 100) / total).toFixed(1)} %` : "0 %";
    }
    return [[["etiqueta", label], ["total", "Colegiados", "int"], ["pct", "Porcentaje"]], rows];
  };
}

for (const [k, [t, l, sql]] of Object.entries(ESTAD)) {
  new Recurso({
    key: "est_" + k,
    title: t,
    singular: "Estadística",
    modulo: M,
    pk: "x",
    lister: mkEstad(sql, l),
    totals: (rows) => [["Total de colegiados", rows.reduce((s, r) => s + Number(r.total || 0), 0)]],
    note: "Se consideran colegiados con N° de registro CIP.",
    ...NOLIM,
  });
}
