"use strict";
/** Módulo de negocio · Seguridad: login, usuarios, roles y permisos, auditoría y copia de seguridad. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("../config");
const {
  audit, execute, getContext, query, transaction,
} = require("../datos/conexion");
const { generarRespaldo } = require("../datos/respaldo");
const {
  API, Proceso, Recurso, asyncHandler, cargarUsuario, emitirToken, getUser, need,
} = require("./nucleo");
const { ApiError } = require("./util");

const MODULOS = [
  "COLEGIADOS", "CERTIFICADOS", "TRAMITE", "CAJA",
  "BIBLIOTECA", "INVENTARIO", "REPORTES", "SEGURIDAD",
];
const ACCIONES = ["VER", "CREAR", "MODIFICAR", "ELIMINAR", "ANULAR"];

function hashPassword(p) {
  const iter = 260000;
  const salt = crypto.randomBytes(16).toString("hex");
  const dk = crypto.pbkdf2Sync(String(p), salt, iter, 32, "sha256").toString("hex");
  return `pbkdf2:sha256:${iter}$${salt}$${dk}`;
}

function verifyPassword(stored, p) {
  try {
    const parts = String(stored || "").split("$");
    if (parts.length !== 3) return false;
    const [methodPart, salt, expectedHex] = parts;
    const mParts = methodPart.split(":");
    if (mParts[0] !== "pbkdf2" || mParts[1] !== "sha256") return false;
    const iter = mParts[2] ? parseInt(mParts[2], 10) : 260000;
    if (!Number.isFinite(iter) || iter <= 0) return false;
    const dk = crypto.pbkdf2Sync(String(p), salt, iter, Buffer.from(expectedHex, "hex").length, "sha256");
    const expBuf = Buffer.from(expectedHex, "hex");
    return dk.length === expBuf.length && crypto.timingSafeEqual(dk, expBuf);
  } catch (_) {
    return false;
  }
}

/** Los usuarios del script SQL traen un hash de ejemplo; se les asigna la contraseña inicial (solo datos). */
async function inicializarClaves() {
  const marca = "$2b$10$HASH_DE_EJEMPLO%";
  const pend = await query("SELECT id_usuario FROM usuario WHERE clave_hash LIKE ?", [marca]);
  if (pend.length) {
    await execute(
      "UPDATE usuario SET clave_hash=? WHERE clave_hash LIKE ?",
      [hashPassword(config.PASSWORD_INICIAL), marca]
    );
    console.log(`[CIP] Contraseña inicial asignada a ${pend.length} usuario(s) del script SQL.`);
  }
}

function perfil(user, permsSet) {
  return {
    id: user.id_usuario,
    username: user.username,
    nombre: user.nombre,
    rol: user.rol,
    id_sede: user.id_sede,
    admin: user.rol === "ADMINISTRADOR",
    permisos: Array.from(permsSet).sort().map((s) => s.split("|")),
  };
}

API.post("/auth/login", asyncHandler(async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  const password = String(b.password || "");
  const u = await query("SELECT id_usuario, clave_hash, activo FROM usuario WHERE username=?", [username], true);
  if (!u || !u.activo || !verifyPassword(u.clave_hash, password)) {
    throw new ApiError("Usuario o contraseña incorrectos, o usuario inactivo.", 401);
  }
  const { user, perms } = await cargarUsuario(u.id_usuario);
  const ctx = getContext();
  if (ctx) {
    ctx.user = user;
    ctx.perms = perms;
  }
  await audit("LOGIN", "usuario", user.id_usuario, "Inicio de sesión");
  res.json({ token: emitirToken(user.id_usuario), usuario: perfil(user, perms) });
}));

API.get("/auth/yo", asyncHandler(async (req, res) => {
  const ctx = getContext();
  res.json({ usuario: perfil(ctx.user, ctx.perms) });
}));

async function cambiarClave(d) {
  const u = getUser();
  const row = await query("SELECT clave_hash FROM usuario WHERE id_usuario=?", [u.id_usuario], true);
  if (!verifyPassword(row.clave_hash, d.actual)) {
    throw new Error("La contraseña actual no es correcta.");
  }
  if (String(d.nueva || "").length < 6) {
    throw new Error("La nueva contraseña debe tener al menos 6 caracteres.");
  }
  if (d.nueva !== d.repetir) {
    throw new Error("La confirmación no coincide.");
  }
  await execute("UPDATE usuario SET clave_hash=? WHERE id_usuario=?", [hashPassword(d.nueva), u.id_usuario]);
  await audit("CLAVE", "usuario", u.id_usuario, "Cambio de contraseña");
  return "Contraseña actualizada.";
}

new Proceso(
  "clave",
  "Cambiar mi contraseña",
  null,
  null,
  [
    { name: "actual", label: "Contraseña actual", type: "password", required: true },
    { name: "nueva", label: "Nueva contraseña (mínimo 6 caracteres)", type: "password", required: true },
    { name: "repetir", label: "Repetir nueva contraseña", type: "password", required: true },
  ],
  cambiarClave
);

// ----------------------------------------------------------------- usuarios y roles
function usrBefore(d, id) {
  const clave = d.clave;
  delete d.clave;
  if (clave) {
    if (String(clave).length < 6) {
      throw new Error("La contraseña debe tener al menos 6 caracteres.");
    }
    d.clave_hash = hashPassword(clave);
  } else if (id === null) {
    throw new Error("Ingrese una contraseña para el nuevo usuario.");
  }
  if (id === getUser().id_usuario && !d.activo) {
    throw new Error("No puede desactivar su propio usuario.");
  }
}

new Recurso({
  key: "usuario",
  title: "Usuarios del sistema",
  singular: "Usuario",
  modulo: "SEGURIDAD",
  table: "usuario",
  pk: "id_usuario",
  fields: [
    { name: "username", label: "Usuario (login)", required: true, maxlength: 30 },
    { name: "nombre", label: "Nombre completo", required: true, maxlength: 100 },
    { name: "clave", label: "Contraseña (en edición, vacío = no cambiar)", type: "password", virtual: true },
    { name: "id_rol", label: "Rol", type: "select", required: true, options: "SELECT id_rol, nombre FROM rol ORDER BY nombre" },
    { name: "id_sede", label: "Sede asignada (vacío = todas)", type: "select", options: "SELECT id_sede, nombre FROM sede ORDER BY nombre" },
    { name: "activo", label: "Usuario activo", type: "checkbox" },
  ],
  columns: [
    ["username", "Usuario"], ["nombre", "Nombre"], ["rol", "Rol"],
    ["sede", "Sede"], ["estado", "Estado", "badge"],
  ],
  select:
    "SELECT u.id_usuario, u.username, u.nombre, r.nombre AS rol, IFNULL(s.nombre,'Todas') AS sede, " +
    "IF(u.activo=1,'ACTIVO','INACTIVO') AS estado FROM usuario u JOIN rol r ON r.id_rol=u.id_rol " +
    "LEFT JOIN sede s ON s.id_sede=u.id_sede {where}",
  order: "u.username",
  can_delete: false,
  before_save: usrBefore,
  defaults: { activo: 1 },
});

new Recurso({
  key: "rol",
  title: "Roles y permisos",
  singular: "Rol",
  modulo: "SEGURIDAD",
  table: "rol",
  pk: "id_rol",
  fields: [{ name: "nombre", label: "Nombre del rol", required: true, maxlength: 40, upper: true }],
  columns: [
    ["nombre", "Rol"],
    ["usuarios", "Usuarios", "int"],
    ["permisos", "Permisos asignados", "int"],
  ],
  select:
    "SELECT r.*, (SELECT COUNT(*) FROM usuario u WHERE u.id_rol=r.id_rol) AS usuarios, " +
    "(SELECT COUNT(*) FROM rol_permiso p WHERE p.id_rol=r.id_rol) AS permisos FROM rol r {where}",
  order: "r.nombre",
  row_actions: [
    { name: "permisos", label: "Permisos", kind: "nav", link: "rol/{id}/permisos", perm: ["SEGURIDAD", "MODIFICAR"] },
  ],
  note:
    "El rol ADMINISTRADOR tiene acceso total siempre. Use «Permisos» para definir qué puede hacer cada uno de los demás roles en cada módulo.",
});

API.get("/seguridad/roles/:id(\\d+)/permisos", asyncHandler(async (req, res) => {
  need("SEGURIDAD", "VER");
  const id = parseInt(req.params.id, 10);
  const rol = await query("SELECT * FROM rol WHERE id_rol=?", [id], true);
  if (!rol) throw new ApiError("Rol no encontrado.", 404);
  const rows = await query("SELECT modulo,accion FROM rol_permiso WHERE id_rol=?", [id]);
  const actuales = rows.map((p) => [p.modulo, p.accion]);
  res.json({ rol, modulos: MODULOS, acciones: ACCIONES, actuales });
}));

API.put("/seguridad/roles/:id(\\d+)/permisos", asyncHandler(async (req, res) => {
  need("SEGURIDAD", "MODIFICAR");
  const id = parseInt(req.params.id, 10);
  const rol = await query("SELECT * FROM rol WHERE id_rol=?", [id], true);
  if (!rol) throw new ApiError("Rol no encontrado.", 404);
  const raw = Array.isArray(req.body?.permisos) ? req.body.permisos : [];
  const marcados = raw.filter(([m, a]) => MODULOS.includes(m) && ACCIONES.includes(a));

  await transaction(async () => {
    await execute("DELETE FROM rol_permiso WHERE id_rol=?", [id]);
    for (const [m, a] of marcados) {
      await execute("INSERT INTO rol_permiso(id_rol,modulo,accion) VALUES (?,?,?)", [id, m, a]);
    }
  });
  await audit("PERMISOS", "rol", id, `${rol.nombre}: ${marcados.length} permisos`);
  res.json({
    ok: true,
    mensaje: "Permisos actualizados. Rigen desde la próxima operación de los usuarios con ese rol.",
  });
}));

// ----------------------------------------------------------------- auditoría
new Recurso({
  key: "auditoria",
  title: "Auditoría de operaciones",
  singular: "Registro",
  modulo: "SEGURIDAD",
  columns: [
    ["fecha", "Fecha y hora"], ["username", "Usuario"], ["accion", "Acción"],
    ["tabla_ref", "Tabla"], ["id_ref", "ID", "int"], ["detalle", "Detalle"],
  ],
  select: "SELECT a.*, u.username FROM auditoria a JOIN usuario u ON u.id_usuario=a.id_usuario {where}",
  order: "a.fecha DESC, a.id_auditoria DESC",
  can_create: false,
  can_edit: false,
  can_delete: false,
  filters: [
    {
      name: "id_usuario", label: "Usuario", type: "select",
      options: "SELECT id_usuario, username FROM usuario ORDER BY username", sql: "a.id_usuario=?",
    },
    { name: "tabla", label: "Tabla", like: true, sql: "a.tabla_ref LIKE ?" },
    { name: "accion", label: "Acción", like: true, sql: "a.accion LIKE ?" },
    { name: "desde", label: "Desde", type: "date", sql: "DATE(a.fecha)>=?" },
    { name: "hasta", label: "Hasta", type: "date", sql: "DATE(a.fecha)<=?" },
  ],
});

// ----------------------------------------------------------------- copias de seguridad
function listaRespaldos() {
  const d = config.BACKUP_DIR;
  if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) return [];
  return fs.readdirSync(d)
    .filter((fn) => fn.endsWith(".sql"))
    .sort()
    .reverse()
    .map((fn) => ({
      nombre: fn,
      kb: Math.round((fs.statSync(path.join(d, fn)).size / 1024) * 10) / 10,
    }));
}

API.get("/seguridad/respaldos", asyncHandler(async (req, res) => {
  need("SEGURIDAD", "VER");
  res.json({ archivos: listaRespaldos() });
}));

API.post("/seguridad/respaldos", asyncHandler(async (req, res) => {
  need("SEGURIDAD", "CREAR");
  const { ruta, metodo } = await generarRespaldo(config);
  const nombre = path.basename(ruta);
  await audit("RESPALDO", "base_datos", 0, nombre);
  res.json({
    ok: true,
    mensaje: `Copia de seguridad generada: ${nombre} (${metodo}).`,
    archivos: listaRespaldos(),
  });
}));

API.get("/seguridad/respaldos/:fn", asyncHandler(async (req, res) => {
  need("SEGURIDAD", "VER");
  const fn = req.params.fn;
  if (path.basename(fn) !== fn || !fn.endsWith(".sql")) {
    throw new ApiError("Archivo no válido.", 404);
  }
  const full = path.join(config.BACKUP_DIR, fn);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new ApiError("Archivo no encontrado.", 404);
  }
  res.download(full, fn);
}));

API.get(/^\/archivo\/(.+)$/, asyncHandler(async (req, res) => {
  const rel = req.params[0];
  const base = path.resolve(config.UPLOAD_DIR);
  const full = path.resolve(path.join(base, rel));
  if (!full.startsWith(base + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new ApiError("Archivo no encontrado.", 404);
  }
  res.sendFile(full);
}));

module.exports = {
  MODULOS,
  ACCIONES,
  hashPassword,
  verifyPassword,
  inicializarClaves,
};
