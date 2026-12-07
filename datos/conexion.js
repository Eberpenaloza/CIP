"use strict";
/** Capa 3 · Acceso a MySQL (mysql2/promise). Todas las consultas son parametrizadas. */
const { AsyncLocalStorage } = require("async_hooks");
const mysql = require("mysql2/promise");
const config = require("../config");

const als = new AsyncLocalStorage();

let pool = null;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: config.DB_HOST,
      port: config.DB_PORT,
      user: config.DB_USER,
      password: config.DB_PASSWORD,
      database: config.DB_NAME,
      charset: "utf8mb4",
      waitForConnections: true,
      connectionLimit: 10,
      dateStrings: true,
      decimalNumbers: true,
    });
  }
  return pool;
}

function runWithContext(ctx, fn) {
  return als.run(ctx, fn);
}

function getContext() {
  return als.getStore() || null;
}

async function withConnection(fn) {
  const ctx = als.getStore();
  if (ctx && ctx.txConn) {
    return fn(ctx.txConn);
  }
  const conn = await getPool().getConnection();
  try {
    return await fn(conn);
  } finally {
    conn.release();
  }
}

async function query(sql, args = [], one = false) {
  const executor = als.getStore()?.txConn || getPool();
  const [rows] = await executor.query(sql, args && args.length ? args : undefined);
  if (one) {
    return rows.length ? rows[0] : null;
  }
  return rows;
}

async function scalar(sql, args = [], defaultVal = null) {
  const r = await query(sql, args, true);
  if (!r) return defaultVal;
  const vals = Object.values(r);
  if (!vals.length || vals[0] === null || vals[0] === undefined) return defaultVal;
  return vals[0];
}

/** Ejecuta INSERT/UPDATE/DELETE. Devuelve el último id insertado. */
async function execute(sql, args = []) {
  const executor = als.getStore()?.txConn || getPool();
  const [res] = await executor.query(sql, args && args.length ? args : undefined);
  return res.insertId;
}

/** Ejecuta y devuelve las filas afectadas. */
async function executeRc(sql, args = []) {
  const executor = als.getStore()?.txConn || getPool();
  const [res] = await executor.query(sql, args && args.length ? args : undefined);
  return res.affectedRows;
}

/** Llama a un procedimiento almacenado sin parámetros OUT. */
async function call(proc, args = []) {
  const ph = args.map(() => "?").join(",");
  const executor = als.getStore()?.txConn || getPool();
  await executor.query(`CALL ${proc}(${ph})`, args);
}

/** Ejecuta un bloque dentro de una transacción MySQL. */
async function transaction(fn) {
  const ctx = als.getStore();
  if (ctx && ctx.txConn) {
    return fn(ctx.txConn);
  }
  const conn = await getPool().getConnection();
  await conn.beginTransaction();
  try {
    const run = async () => {
      const res = await fn(conn);
      await conn.commit();
      return res;
    };
    if (ctx) {
      ctx.txConn = conn;
      try {
        return await run();
      } finally {
        ctx.txConn = null;
      }
    }
    return await als.run({ txConn: conn }, run);
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // ignorar error de rollback
    }
    throw err;
  } finally {
    conn.release();
  }
}

/** Registra la operación en la tabla auditoria. */
async function audit(accion, tabla, idRef, detalle = null) {
  const u = als.getStore()?.user;
  if (!u) return;
  try {
    await execute(
      "INSERT INTO auditoria(id_usuario,accion,tabla_ref,id_ref,detalle) VALUES (?,?,?,?,?)",
      [
        u.id_usuario,
        String(accion || "").slice(0, 30),
        String(tabla || "").slice(0, 40),
        parseInt(idRef || 0, 10) || 0,
        String(detalle || "").slice(0, 200),
      ]
    );
  } catch (_) {
    // No interrumpir operación si falla auditoría
  }
}

const CHECKS = {
  ck_caja_monto: "El monto debe ser mayor a cero.",
  ck_deuda_importe: "El importe de la deuda debe ser mayor a cero.",
  ck_extracto_monto: "El monto debe ser mayor a cero y las comisiones/ITF no pueden ser negativos.",
  ck_presupuesto_monto: "El monto aprobado no puede ser negativo.",
  ck_fam_benef: "Un beneficiario requiere un porcentaje entre 0.01 y 100; un no beneficiario no lleva porcentaje.",
  ck_cert_vigencia: "La vigencia no puede ser anterior a la fecha de emisión.",
  ck_col_fechas: "La fecha de título no puede ser anterior a la fecha de egreso.",
  ck_libro_ejemplares: "Los ejemplares no pueden ser negativos.",
  ck_exp_folios: "Los folios deben ser mayores a cero.",
  ck_exp_remitente: "Indique un colegiado o el nombre del remitente.",
  ck_caja_nombre: "Indique el nombre o seleccione un colegiado.",
  ck_deuda_pago: "Estado de deuda inconsistente con el movimiento de pago.",
};

function isDbConnError(e) {
  if (!e) return false;
  if ([2002, 2003, 1045, 1049].includes(e.errno)) return true;
  if (["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EHOSTUNREACH", "PROTOCOL_CONNECTION_LOST"].includes(e.code)) return true;
  return false;
}

function isMySqlError(e) {
  if (!e) return false;
  return typeof e.errno === "number" || typeof e.sqlState === "string" || isDbConnError(e);
}

/** Convierte un error de MySQL en un mensaje entendible para el usuario. */
function errMsg(e) {
  const errno = e?.errno || 0;
  const text = e?.sqlMessage || e?.message || String(e);

  if (errno === 1062) {
    const m = /for key '([^']+)'/.exec(text);
    const key = (m ? m[1] : "").split(".").pop();
    const nice = {
      uq_colegiado_dni: "Ya existe un colegiado con ese DNI.",
      uq_colegiado_reg: "Ya existe un colegiado con ese N° de registro CIP.",
      uq_usuario_username: "Ese nombre de usuario ya existe.",
      uq_libro_codigo: "Ya existe un libro con ese código.",
      uq_bien_codigo: "Ya existe un bien con ese código patrimonial.",
      uq_cuenta_nro: "Ya existe una cuenta con ese número.",
      uq_extracto_op: "Esa operación ya está registrada para la cuenta.",
      uq_presupuesto: "Ya existe esa partida para el año y tipo indicados.",
      uq_rol_permiso: "El permiso ya existe.",
    };
    return nice[key] || "Ya existe un registro con ese valor único.";
  }
  if (errno === 1451) {
    return "No se puede eliminar: el registro está siendo usado por otros datos.";
  }
  if (errno === 1452) {
    return "Referencia inválida: uno de los valores seleccionados no existe.";
  }
  if (errno === 3819 || /check constraint/i.test(text)) {
    const m = /'(ck_\w+)'/.exec(text);
    if (m && CHECKS[m[1]]) return CHECKS[m[1]];
    return "Algún dato no cumple las reglas de validación de la base de datos.";
  }
  if (errno === 1048) {
    return "Falta un dato obligatorio: " + text;
  }
  if ([1265, 1366, 1292, 1264].includes(errno)) {
    return "Algún valor tiene un formato inválido: " + text;
  }
  if (isDbConnError(e)) {
    return "No se pudo conectar a MySQL. Revise config.js (usuario, clave, base de datos). Detalle: " + text;
  }
  return text;
}

async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  getPool,
  runWithContext,
  getContext,
  withConnection,
  query,
  scalar,
  execute,
  executeRc,
  call,
  transaction,
  audit,
  isDbConnError,
  isMySqlError,
  errMsg,
  closePool,
};
