"use strict";
/** Módulo de negocio · Caja y bancos: movimientos, cuadre, extracto bancario, presupuesto y tablas de apoyo. */
const { audit, execute, getContext, query, scalar } = require("../datos/conexion");
const { Recurso, getUser } = require("./nucleo");
const { ApiError, Where, money, todayIso } = require("./util");

const SIMPLE = (name, label, extra = {}) => ({
  name,
  label,
  required: true,
  maxlength: extra.maxlength || 100,
  ...extra,
});

const OPT_TC = "SELECT id_tipo_comprobante, nombre FROM tipo_comprobante ORDER BY nombre";
const OPT_SEDE = "SELECT id_sede, nombre FROM sede ORDER BY nombre";
const FORMAS = ["EFECTIVO", "DEPOSITO", "TRANSFERENCIA", "CHEQUE"];

// ----------------------------------------------------------------- tablas de apoyo
new Recurso({
  key: "tipo_comprobante",
  title: "Comprobantes de pago",
  singular: "Comprobante",
  modulo: "CAJA",
  table: "tipo_comprobante",
  pk: "id_tipo_comprobante",
  fields: [SIMPLE("nombre", "Tipo de comprobante", { maxlength: 40 })],
  columns: [["nombre", "Comprobante"]],
  order: "nombre",
});

new Recurso({
  key: "concepto_pago",
  title: "Conceptos de pago",
  singular: "Concepto",
  modulo: "CAJA",
  table: "concepto_pago",
  pk: "id_concepto",
  fields: [
    SIMPLE("nombre", "Concepto", { maxlength: 80 }),
    { name: "tipo", label: "Tipo", type: "select", required: true, options: ["CUOTA", "MULTA", "CERTIFICADO", "OTRO"] },
    { name: "importe_ref", label: "Importe de referencia (S/)", type: "number", required: true, min: 0 },
  ],
  columns: [["nombre", "Concepto"], ["tipo", "Tipo"], ["importe_ref", "Importe ref. (S/)", "money"]],
  order: "tipo, nombre",
});

new Recurso({
  key: "cuenta_bancaria",
  title: "Cuentas bancarias",
  singular: "Cuenta bancaria",
  modulo: "CAJA",
  table: "cuenta_bancaria",
  pk: "id_cuenta",
  fields: [
    SIMPLE("banco", "Banco", { maxlength: 60 }),
    SIMPLE("nro_cuenta", "N° de cuenta", { maxlength: 25 }),
    { name: "moneda", label: "Moneda", type: "select", required: true, options: [["PEN", "Soles (PEN)"], ["USD", "Dólares (USD)"]] },
  ],
  columns: [["banco", "Banco"], ["nro_cuenta", "N° de cuenta"], ["moneda", "Moneda"]],
  order: "banco",
});

// ----------------------------------------------------------------- movimientos
const NOMBRE = "COALESCE(m.nombre, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres))";
const SELECT_MOV = `SELECT m.id_movimiento, m.fecha, m.tipo_operacion, tc.nombre AS comprobante, m.nro_comprobante,
  ${NOMBRE} AS nombre, m.detalle, IF(m.tipo_operacion='INGRESO',m.monto,0) AS ingreso, IF(m.tipo_operacion='GASTO',m.monto,0) AS gasto,
  m.forma_pago, s.nombre AS sede, m.estado, m.observacion
  FROM movimiento_caja m JOIN tipo_comprobante tc ON tc.id_tipo_comprobante=m.id_tipo_comprobante
  JOIN sede s ON s.id_sede=m.id_sede LEFT JOIN colegiado c ON c.id_colegiado=m.id_colegiado {where}`;

const FILTROS = [
  { name: "desde", label: "Desde (fecha)", type: "date", sql: "DATE(m.fecha)>=?" },
  { name: "hasta", label: "Hasta (fecha)", type: "date", sql: "DATE(m.fecha)<=?" },
  {
    name: "nombre", label: "Nombre / colegiado", like: true,
    sql: "(m.nombre LIKE ? OR CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ?)",
  },
  { name: "nro", label: "N° comprobante", like: true, sql: "m.nro_comprobante LIKE ?" },
  { name: "tipo", label: "Tipo de operación", type: "select", options: [["INGRESO", "Ingresos"], ["GASTO", "Gastos"]], sql: "m.tipo_operacion=?" },
  {
    name: "estado", label: "Estado del registro", type: "select",
    options: [["VALIDO", "Válidos"], ["ANULADO", "Anulados"], ["OBSERVADO", "Observados"]],
    sql: "m.estado=?",
  },
  { name: "forma", label: "Forma de pago", type: "select", options: FORMAS, sql: "m.forma_pago=?" },
  { name: "id_sede", label: "Sede", type: "select", options: OPT_SEDE, sql: "m.id_sede=?" },
];

const COLS_GENERAL = [
  ["fecha", "Fecha"], ["comprobante", "Comprobante de pago"], ["nro_comprobante", "N° comprobante"],
  ["nombre", "Nombre"], ["detalle", "Detalle"], ["ingreso", "Ingreso (S/)", "money"],
  ["gasto", "Gasto (S/)", "money"], ["forma_pago", "Forma de pago"], ["estado", "Estado", "badge"],
];
const COLS_CONSULTA = [
  ["fecha", "Fecha"], ["comprobante", "Comprobante"], ["nro_comprobante", "N°"],
  ["nombre", "Nombre"], ["detalle", "Detalle"], ["ingreso", "Ingreso", "money"],
  ["gasto", "Gasto", "money"], ["estado", "Estado", "badge"],
];

const MOV_FIELDS = [
  { name: "tipo_operacion", label: "Tipo de operación", type: "select", required: true, options: [["INGRESO", "Ingreso"], ["GASTO", "Gasto"]] },
  { name: "id_tipo_comprobante", label: "Comprobante de pago", type: "select", required: true, options: OPT_TC },
  { name: "nro_comprobante", label: "N° de comprobante", required: true, maxlength: 20 },
  { name: "monto", label: "Monto (S/)", type: "number", required: true, min: 0.01 },
  { name: "forma_pago", label: "Forma de pago", type: "select", required: true, options: FORMAS },
  { name: "id_sede", label: "Sede", type: "select", required: true, options: OPT_SEDE },
  { name: "id_colegiado", label: "Colegiado (si el pago corresponde a un colegiado)", type: "colpick", wide: true },
  { name: "nombre", label: "Nombre (si NO es colegiado: proveedor, tercero…)", maxlength: 150, wide: true },
  { name: "detalle", label: "Detalle de la operación", required: true, maxlength: 200, wide: true },
  {
    name: "id_presupuesto", label: "Partida presupuestal (opcional)", type: "select",
    options: "SELECT id_presupuesto, CONCAT(anio,' · ',tipo,' · ',concepto) FROM presupuesto ORDER BY anio DESC, tipo, concepto",
  },
  { name: "observacion", label: "Observación", maxlength: 200, wide: true },
];

async function movBefore(d, id) {
  if (!d.id_colegiado && !d.nombre) {
    throw new Error("Indique el nombre o seleccione un colegiado.");
  }
  if (Number(d.monto) <= 0) {
    throw new Error("El monto debe ser mayor a cero.");
  }
  if (id === null) {
    d.id_usuario = getUser().id_usuario;
  } else if ((await scalar("SELECT estado FROM movimiento_caja WHERE id_movimiento=?", [id])) === "ANULADO") {
    throw new Error("No se puede modificar una operación anulada.");
  }
}

async function cambiarEstado(id, nuevo, obs, accion) {
  const m = await query("SELECT estado FROM movimiento_caja WHERE id_movimiento=?", [id], true);
  if (!m) throw new ApiError("Movimiento no encontrado.", 404);
  if (m.estado === "ANULADO") throw new ApiError("La operación ya está anulada.");
  if (nuevo === "ANULADO") {
    if (await scalar("SELECT COUNT(*) FROM certificado WHERE id_movimiento=? AND estado='EMITIDO'", [id], 0)) {
      throw new ApiError("Este cobro respalda un certificado emitido. Anule primero el certificado.");
    }
    await execute("UPDATE deuda SET estado='PENDIENTE', id_movimiento=NULL WHERE id_movimiento=?", [id]);
  }
  await execute(
    "UPDATE movimiento_caja SET estado=?, observacion=? WHERE id_movimiento=?",
    [nuevo, obs ? obs.slice(0, 200) : null, id]
  );
  await audit(accion, "movimiento_caja", id, (obs || "").slice(0, 150));
}

function requireObs(body) {
  const o = String(body?.obs || "").trim();
  if (!o) throw new ApiError("Indique el motivo.");
  return o;
}

function totalesMov(rows) {
  const v = rows.filter((r) => r.estado === "VALIDO");
  const ing = v.reduce((s, r) => s + Number(r.ingreso || 0), 0);
  const gas = v.reduce((s, r) => s + Number(r.gasto || 0), 0);
  return [
    ["Ingresos válidos (S/)", money(ing)],
    ["Gastos válidos (S/)", money(gas)],
    ["Saldo (S/)", money(ing - gas)],
  ];
}

function subMov(rows) {
  const t = totalesMov(rows);
  return `Ingresos S/ ${t[0][1]} · Gastos S/ ${t[1][1]} · Saldo S/ ${t[2][1]} (solo operaciones válidas)`;
}

new Recurso({
  key: "movimiento",
  title: "Movimientos de caja",
  singular: "Movimiento",
  modulo: "CAJA",
  table: "movimiento_caja",
  pk: "id_movimiento",
  fields: MOV_FIELDS,
  columns: COLS_GENERAL,
  select: SELECT_MOV,
  order: "m.fecha DESC, m.id_movimiento DESC",
  filters: FILTROS,
  before_save: movBefore,
  edit_when: (r) => r.estado !== "ANULADO",
  new_label: "Registrar movimiento",
  totals: totalesMov,
  subtitle: subMov,
  defaults: async () => ({
    tipo_operacion: "INGRESO",
    forma_pago: "EFECTIVO",
    id_sede: getUser().id_sede || (await scalar("SELECT MIN(id_sede) FROM sede")),
  }),
  row_actions: [
    {
      name: "observar", label: "Observar", kind: "post", perm: ["CAJA", "MODIFICAR"], prompt: "Motivo de la observación",
      when: (r) => r.estado === "VALIDO",
      handler: async (id, b) => {
        await cambiarEstado(id, "OBSERVADO", requireObs(b), "OBSERVAR_CAJA");
        return "Operación observada.";
      },
    },
    {
      name: "validar", label: "Validar", kind: "post", perm: ["CAJA", "MODIFICAR"],
      when: (r) => r.estado === "OBSERVADO",
      handler: async (id) => {
        await cambiarEstado(id, "VALIDO", null, "VALIDAR_CAJA");
        return "Operación validada.";
      },
    },
    {
      name: "anular", label: "Anular", kind: "post", cls: "danger", perm: ["CAJA", "ANULAR"], prompt: "Motivo de la anulación",
      when: (r) => r.estado !== "ANULADO",
      handler: async (id, b) => {
        await cambiarEstado(id, "ANULADO", requireObs(b), "ANULAR_CAJA");
        return "Operación anulada.";
      },
    },
  ],
});

new Recurso({
  key: "movimiento_consulta",
  title: "Movimiento de caja (solo consulta)",
  singular: "Movimiento",
  modulo: "CAJA",
  columns: COLS_CONSULTA,
  pk: "id_movimiento",
  select: SELECT_MOV,
  order: "m.fecha DESC, m.id_movimiento DESC",
  filters: FILTROS,
  can_create: false,
  can_edit: false,
  can_delete: false,
  totals: totalesMov,
  subtitle: subMov,
  note: "Vista de solo lectura: no permite modificaciones.",
});

// ----------------------------------------------------------------- cuadre de caja
async function cuadreLister(a) {
  const w = new Where().add("estado='VALIDO'");
  if (a.desde) w.add("DATE(fecha)>=?", a.desde);
  if (a.hasta) w.add("DATE(fecha)<=?", a.hasta);
  if (a.id_sede) w.add("id_sede=?", a.id_sede);

  const rows = await query(
    `SELECT DATE(fecha) AS dia, SUM(IF(tipo_operacion='INGRESO',monto,0)) AS ingresos,
      SUM(IF(tipo_operacion='GASTO',monto,0)) AS gastos, SUM(IF(tipo_operacion='INGRESO',monto,-monto)) AS saldo,
      COUNT(*) AS operaciones FROM movimiento_caja ${w.sql} GROUP BY DATE(fecha) ORDER BY dia DESC LIMIT 400`,
    w.args
  );
  const ctx = getContext();
  if (ctx) {
    ctx.extra.cuadre_fp = await query(
      `SELECT forma_pago, SUM(IF(tipo_operacion='INGRESO',monto,0)) AS i, SUM(IF(tipo_operacion='GASTO',monto,0)) AS g
       FROM movimiento_caja ${w.sql} GROUP BY forma_pago`,
      w.args
    );
  }
  const cols = [
    ["dia", "Día"], ["operaciones", "Operaciones", "int"],
    ["ingresos", "Ingresos (S/)", "money"], ["gastos", "Gastos (S/)", "money"],
    ["saldo", "Saldo del día (S/)", "money"],
  ];
  return [cols, rows];
}

function totCuadre(rows) {
  const ing = rows.reduce((s, r) => s + Number(r.ingresos || 0), 0);
  const gas = rows.reduce((s, r) => s + Number(r.gastos || 0), 0);
  const t = [["Ingresos (S/)", money(ing)], ["Gastos (S/)", money(gas)], ["Saldo (S/)", money(ing - gas)]];
  const fp = getContext()?.extra?.cuadre_fp || [];
  return t.concat(fp.map((r) => [`${r.forma_pago} (neto S/)`, money(Number(r.i || 0) - Number(r.g || 0))]));
}

new Recurso({
  key: "cuadre",
  title: "Cuadre de caja por día",
  singular: "Cuadre",
  modulo: "CAJA",
  pk: "dia",
  lister: cuadreLister,
  can_create: false,
  can_edit: false,
  can_delete: false,
  filters: [
    { name: "desde", label: "Desde", type: "date" },
    { name: "hasta", label: "Hasta", type: "date" },
    { name: "id_sede", label: "Sede", type: "select", options: OPT_SEDE },
  ],
  totals: totCuadre,
  note: "Solo se consideran las operaciones en estado VÁLIDO.",
});

// ----------------------------------------------------------------- extracto bancario
function extractoBefore(d) {
  for (const k of ["comision_banco", "itf"]) {
    if (d[k] === null || d[k] === undefined) d[k] = 0;
  }
  if (d.id_movimiento && d.estado === "NO_RECONOCIDA") d.estado = "RECONOCIDA";
  if (!d.id_movimiento && d.estado === "RECONOCIDA") d.estado = "NO_RECONOCIDA";
}

new Recurso({
  key: "extracto",
  title: "Extracto bancario",
  singular: "Operación bancaria",
  modulo: "CAJA",
  table: "extracto_bancario",
  pk: "id_extracto",
  fields: [
    {
      name: "id_cuenta", label: "Cuenta bancaria", type: "select", required: true,
      options: "SELECT id_cuenta, CONCAT(banco,' · ',nro_cuenta) FROM cuenta_bancaria ORDER BY banco",
    },
    { name: "fecha_operacion", label: "Fecha de operación", type: "date", required: true },
    { name: "tipo_operacion", label: "Tipo de operación", type: "select", required: true, options: [["INGRESO", "Ingreso"], ["SALIDA", "Salida"]] },
    { name: "nro_operacion", label: "N° de operación", required: true, maxlength: 20 },
    { name: "tipo_deposito", label: "Tipo de depósito", type: "select", required: true, options: ["EFECTIVO", "TRANSFERENCIA", "CHEQUE"] },
    { name: "depositario", label: "Depositario", required: true, maxlength: 120 },
    { name: "detalle", label: "Detalle del depósito", required: true, maxlength: 200, wide: true },
    { name: "monto", label: "Monto (S/)", type: "number", required: true, min: 0.01 },
    { name: "comision_banco", label: "Comisiones del banco", type: "number", min: 0 },
    { name: "itf", label: "ITF", type: "number", min: 0 },
    {
      name: "id_movimiento", label: "Comprobante registrado en caja (conciliación)", type: "select", wide: true,
      options: "SELECT id_movimiento, CONCAT(nro_comprobante,' · ',DATE(fecha),' · S/ ',monto,' · ',LEFT(detalle,40)) FROM movimiento_caja WHERE estado='VALIDO' ORDER BY fecha DESC LIMIT 400",
    },
    {
      name: "estado", label: "Estado", type: "select", required: true,
      options: [["RECONOCIDA", "Operación reconocida"], ["NO_RECONOCIDA", "Operación no reconocida"]],
    },
    { name: "observaciones", label: "Observaciones", maxlength: 200, wide: true },
  ],
  columns: [
    ["fecha_operacion", "Fecha"], ["banco", "Banco"], ["nro_operacion", "N° operación"],
    ["tipo_operacion", "Tipo"], ["tipo_deposito", "Depósito"], ["depositario", "Depositario"],
    ["detalle", "Detalle"], ["monto", "Monto", "money"], ["comision_banco", "Comisión", "money"],
    ["itf", "ITF", "money"], ["comprobante_caja", "Comprobante en caja"], ["estado", "Estado", "badge"],
  ],
  select:
    "SELECT x.*, cb.banco, (SELECT m.nro_comprobante FROM movimiento_caja m WHERE m.id_movimiento=x.id_movimiento) AS comprobante_caja " +
    "FROM extracto_bancario x JOIN cuenta_bancaria cb ON cb.id_cuenta=x.id_cuenta {where}",
  order: "x.fecha_operacion DESC, x.id_extracto DESC",
  before_save: extractoBefore,
  filters: [
    { name: "id_cuenta", label: "Cuenta", type: "select", options: "SELECT id_cuenta, CONCAT(banco,' · ',nro_cuenta) FROM cuenta_bancaria", sql: "x.id_cuenta=?" },
    { name: "estado", label: "Estado", type: "select", options: [["RECONOCIDA", "Reconocida"], ["NO_RECONOCIDA", "No reconocida"]], sql: "x.estado=?" },
    { name: "desde", label: "Desde", type: "date", sql: "x.fecha_operacion>=?" },
    { name: "hasta", label: "Hasta", type: "date", sql: "x.fecha_operacion<=?" },
  ],
  defaults: () => ({
    estado: "NO_RECONOCIDA",
    tipo_operacion: "INGRESO",
    tipo_deposito: "TRANSFERENCIA",
    comision_banco: 0,
    itf: 0,
    fecha_operacion: todayIso(),
  }),
  note: "Registre el extracto del banco y vincule cada operación con su comprobante de caja para marcarla como reconocida.",
});

// ----------------------------------------------------------------- presupuesto
new Recurso({
  key: "presupuesto",
  title: "Presupuesto de ingresos y gastos",
  singular: "Partida",
  modulo: "CAJA",
  table: "presupuesto",
  pk: "id_presupuesto",
  fields: [
    { name: "anio", label: "Año", type: "number", step: "1", required: true, min: 2000 },
    { name: "tipo", label: "Tipo", type: "select", required: true, options: [["INGRESO", "Ingreso"], ["GASTO", "Gasto"]] },
    { name: "concepto", label: "Concepto / partida", required: true, maxlength: 120, wide: true },
    { name: "monto_aprobado", label: "Monto aprobado (S/)", type: "number", required: true, min: 0 },
    { name: "fecha_aprobacion", label: "Fecha de aprobación", type: "date" },
    { name: "acta_asamblea", label: "Acta de asamblea departamental", maxlength: 60 },
  ],
  columns: [
    ["anio", "Año", "int"], ["tipo", "Tipo"], ["concepto", "Concepto"],
    ["monto_aprobado", "Aprobado (S/)", "money"], ["ejecutado", "Ejecutado (S/)", "money"],
    ["saldo", "Saldo (S/)", "money"], ["fecha_aprobacion", "Aprobado el"], ["acta_asamblea", "Acta"],
  ],
  select:
    "SELECT p.*, IFNULL(SUM(m.monto),0) AS ejecutado, p.monto_aprobado-IFNULL(SUM(m.monto),0) AS saldo FROM presupuesto p " +
    "LEFT JOIN movimiento_caja m ON m.id_presupuesto=p.id_presupuesto AND m.estado='VALIDO' {where} GROUP BY p.id_presupuesto",
  order: "p.anio DESC, p.tipo, p.concepto",
  filters: [
    { name: "anio", label: "Año", type: "number", step: "1", sql: "p.anio=?" },
    { name: "tipo", label: "Tipo", type: "select", options: ["INGRESO", "GASTO"], sql: "p.tipo=?" },
  ],
  defaults: () => ({ anio: new Date().getFullYear(), tipo: "INGRESO" }),
  note:
    "Registre aquí el presupuesto aprobado por la asamblea departamental. La ejecución se calcula con los movimientos de caja válidos vinculados a cada partida.",
});
