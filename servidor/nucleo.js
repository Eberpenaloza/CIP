"use strict";
/** Capa 2 · núcleo de la lógica de negocio: API REST, seguridad por token y marco de recursos.
 *
 * Cada módulo de negocio declara sus «recursos» (tablas con listado, alta, edición, baja y acciones)
 * y «procesos» (formularios de una sola operación). El núcleo los expone como API REST (JSON) y
 * publica los metadatos que el cliente web usa para construir sus pantallas.
 */
const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const config = require("../config");
const {
  audit, errMsg, execute, getContext, isDbConnError, isMySqlError, query, runWithContext,
} = require("../datos/conexion");
const {
  ApiError, applyFilters, exportResponse, fieldMeta, readBody, rowForForm,
} = require("./util");

const API = express.Router();
const RECURSOS = {};
const PROCESOS = {};
const PUBLIC_MATCHERS = [
  (p) => p === "/salud",
  (p) => p === "/auth/login",
  (p) => /^\/publico\/certificados\/[^/]+\/\d+$/.test(p),
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_CONTENT_LENGTH },
});

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// ----------------------------------------------------------------- autenticación por token
function emitirToken(uid) {
  const payload = {
    uid,
    exp: Math.floor(Date.now() / 1000) + config.TOKEN_HORAS * 3600,
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", config.SECRET_KEY)
    .update("cip-token." + b64)
    .digest("base64url");
  return `${b64}.${sig}`;
}

function verificarToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  const expected = crypto
    .createHmac("sha256", config.SECRET_KEY)
    .update("cip-token." + b64)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!data || !data.exp || Math.floor(Date.now() / 1000) > data.exp) return null;
    return data;
  } catch (_) {
    return null;
  }
}

async function cargarUsuario(uid) {
  const row = await query(
    "SELECT u.id_usuario,u.username,u.nombre,u.id_rol,u.id_sede,u.activo,r.nombre AS rol " +
      "FROM usuario u JOIN rol r ON r.id_rol=u.id_rol WHERE u.id_usuario=?",
    [uid],
    true
  );
  if (!row || !row.activo) return { user: null, perms: new Set() };
  const permRows = await query("SELECT modulo,accion FROM rol_permiso WHERE id_rol=?", [row.id_rol]);
  const perms = new Set(permRows.map((p) => `${p.modulo}|${p.accion}`));
  return { user: row, perms };
}

function getUser() {
  return getContext()?.user || null;
}

function getPerms() {
  return getContext()?.perms || new Set();
}

function can(modulo, accion = "VER") {
  const u = getUser();
  if (!u) return false;
  return u.rol === "ADMINISTRADOR" || getPerms().has(`${modulo}|${accion}`);
}

function need(modulo, accion = "VER") {
  if (!getUser()) {
    throw new ApiError("Debe iniciar sesión.", 401);
  }
  if (!can(modulo, accion)) {
    throw new ApiError("No tiene permiso para realizar esta acción. Solicítelo al administrador.", 403);
  }
}

// Middleware de contexto y autenticación para toda la API
API.use((req, res, next) => {
  runWithContext({ user: null, perms: new Set(), extra: {} }, () => {
    Promise.resolve()
      .then(async () => {
        if (req.method === "OPTIONS") return next();
        const h = req.headers.authorization || "";
        const ctx = getContext();
        if (h.startsWith("Bearer ")) {
          const data = verificarToken(h.slice(7));
          if (data && data.uid) {
            const loaded = await cargarUsuario(data.uid);
            ctx.user = loaded.user;
            ctx.perms = loaded.perms;
          }
        }
        const isPublic = PUBLIC_MATCHERS.some((m) => m(req.path));
        if (!isPublic && !ctx.user) {
          throw new ApiError("Sesión no válida o vencida. Inicie sesión nuevamente.", 401);
        }
        next();
      })
      .catch(next);
  });
});

// ----------------------------------------------------------------- Recursos
class Recurso {
  constructor(opts) {
    Object.assign(this, {
      table: null,
      pk: null,
      fields: [],
      columns: [],
      select: null,
      order: null,
      filters: [],
      before_save: null,
      after_save: null,
      defaults: null,
      totals: null,
      note: null,
      can_create: true,
      can_edit: true,
      can_delete: true,
      row_actions: [],
      where_hook: null,
      lister: null,
      custom_create: null,
      uploads: null,
      edit_when: null,
      new_label: "Nuevo",
      intro: null,
      nav: null,
      subtitle: null,
      limit: 1000,
    }, opts);

    if (!this.order && this.columns.length) {
      this.order = this.columns[0][0];
    }
    this.base_select = this.select || (this.table ? `SELECT * FROM ${this.table}` : null);
    this.data_fields = this.fields.filter((f) => !["section", "file"].includes(f.type) && !f.virtual);
    RECURSOS[this.key] = this;
  }

  accionesVisibles() {
    const out = [];
    for (const a of this.row_actions) {
      if (a.perm && !can(...a.perm)) continue;
      const item = {};
      for (const k of ["name", "label", "kind", "cls", "confirm", "prompt", "link", "pdf"]) {
        if (k in a && a[k] !== undefined) item[k] = a[k];
      }
      out.push(item);
    }
    return out;
  }

  async meta() {
    const navVal = typeof this.nav === "function" ? await this.nav() : this.nav;
    const defVal = typeof this.defaults === "function" ? await this.defaults() : (this.defaults || {});
    return {
      key: this.key,
      title: this.title,
      singular: this.singular,
      modulo: this.modulo,
      pk: this.pk,
      columns: this.columns.map((c) => ({ key: c[0], label: c[1], kind: c[2] || null })),
      filters: await fieldMeta(this.filters.map((f) => ({ ...f, filter: true }))),
      fields: await fieldMeta(this.fields),
      can: {
        create: Boolean(this.can_create && this.fields.length && can(this.modulo, "CREAR")),
        edit: Boolean(this.can_edit && this.fields.length && can(this.modulo, "MODIFICAR")),
        delete: Boolean(this.can_delete && can(this.modulo, "ELIMINAR")),
      },
      actions: this.accionesVisibles(),
      note: this.note,
      new_label: this.new_label,
      intro: this.intro,
      nav: navVal,
      defaults: defVal,
      uploads: Object.keys(this.uploads || {}),
    };
  }

  accionesFila(r) {
    const acc = [];
    for (const a of this.row_actions) {
      if (a.perm && !can(...a.perm)) continue;
      if (a.when && !a.when(r)) continue;
      acc.push(a.name);
    }
    if (this.can_edit && this.fields.length && can(this.modulo, "MODIFICAR") && (!this.edit_when || this.edit_when(r))) {
      acc.push("_editar");
    }
    if (this.can_delete && can(this.modulo, "ELIMINAR")) {
      acc.push("_eliminar");
    }
    return acc;
  }

  async listar(req, res) {
    need(this.modulo, "VER");
    const a = req.query;
    let cols = this.columns;
    let rows;

    if (this.lister) {
      const result = await this.lister(a);
      if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && Array.isArray(result[1])) {
        [cols, rows] = result;
      } else {
        rows = result;
      }
    } else {
      const w = applyFilters(this.filters, a);
      if (this.where_hook) await this.where_hook(w, a);
      const sql = this.base_select.includes("{where}")
        ? this.base_select.replace("{where}", w.sql)
        : this.base_select + w.sql;
      const lim = ["pdf", "xlsx"].includes(a.fmt) ? "" : ` LIMIT ${this.limit}`;
      const fullSql = this.order ? `${sql} ORDER BY ${this.order}${lim}` : `${sql}${lim}`;
      rows = await query(fullSql, w.args);
    }

    if (a.fmt === "pdf" || a.fmt === "xlsx") {
      const sub = this.subtitle ? await this.subtitle(rows) : null;
      return exportResponse(res, a.fmt, this.title, cols, rows, sub);
    }

    for (const r of rows) {
      r._id = this.pk ? r[this.pk] : null;
      r._acc = this.accionesFila(r);
    }

    return res.json({
      rows,
      totals: this.totals ? await this.totals(rows) : null,
      columns: cols.map((c) => ({ key: c[0], label: c[1], kind: c[2] || null })),
      truncated: Boolean(this.limit && rows.length >= this.limit),
    });
  }

  async obtener(id) {
    need(this.modulo, "VER");
    const row = await query(`SELECT * FROM ${this.table} WHERE ${this.pk}=?`, [id], true);
    if (!row) throw new ApiError("Registro no encontrado.", 404);
    return { valores: await rowForForm(this.fields, row), id };
  }

  async guardar(id, body) {
    need(this.modulo, id === null ? "CREAR" : "MODIFICAR");
    if (id === null && this.custom_create) {
      const { id: nuevo, mensaje } = await this.custom_create(body);
      return { ok: true, id: nuevo, mensaje };
    }
    const { data, errors } = await readBody(this.fields, body);
    if (errors.length) throw new ApiError(errors.join(" "));
    if (this.before_save) {
      try {
        await this.before_save(data, id);
      } catch (e) {
        throw new ApiError(e.message || String(e));
      }
    }

    const fieldNames = new Set(this.fields.map((f) => f.name));
    const names = this.data_fields.map((f) => f.name);
    const extraKeys = Object.keys(data).filter((k) => !names.includes(k) && !fieldNames.has(k));
    const cols = [...names, ...extraKeys].filter((c) => c in data);

    let nuevo = id;
    if (id === null) {
      const ph = cols.map(() => "?").join(",");
      nuevo = await execute(
        `INSERT INTO ${this.table}(${cols.join(",")}) VALUES (${ph})`,
        cols.map((c) => data[c])
      );
      await audit("CREAR", this.table, nuevo, `${this.singular} creado`);
    } else {
      const exists = await query(`SELECT 1 FROM ${this.table} WHERE ${this.pk}=?`, [id], true);
      if (!exists) throw new ApiError("Registro no encontrado.", 404);
      const setSql = cols.map((c) => `${c}=?`).join(",");
      await execute(
        `UPDATE ${this.table} SET ${setSql} WHERE ${this.pk}=?`,
        [...cols.map((c) => data[c]), id]
      );
      await audit("MODIFICAR", this.table, id, `${this.singular} modificado`);
    }

    if (this.after_save) await this.after_save(nuevo, data);
    return { ok: true, id: nuevo, mensaje: "Registro guardado correctamente." };
  }

  async eliminar(id) {
    need(this.modulo, "ELIMINAR");
    if (!this.can_delete) throw new ApiError("Este registro no se puede eliminar.", 403);
    await execute(`DELETE FROM ${this.table} WHERE ${this.pk}=?`, [id]);
    await audit("ELIMINAR", this.table, id, `${this.singular} eliminado`);
    return { ok: true, mensaje: "Registro eliminado." };
  }

  async accion(id, name, body) {
    const a = this.row_actions.find((x) => x.name === name && x.handler);
    if (!a) throw new ApiError("Acción no disponible.", 404);
    if (a.perm) need(...a.perm);
    const msg = await a.handler(id, body || {});
    return { ok: true, mensaje: msg || "Operación realizada." };
  }

  async subir(id, campo, file) {
    need(this.modulo, this.table ? "MODIFICAR" : "CREAR");
    const h = (this.uploads || {})[campo];
    if (!h) throw new ApiError("Campo de archivo no válido.", 404);
    if (!file || !file.originalname) throw new ApiError("Seleccione un archivo.");
    await h(id, file);
    return { ok: true, mensaje: "Archivo guardado." };
  }
}

function getRec(key) {
  const r = RECURSOS[key];
  if (!r) throw new ApiError("Recurso no encontrado.", 404);
  return r;
}

API.get("/r/:key/meta", asyncHandler(async (req, res) => {
  const r = getRec(req.params.key);
  need(r.modulo, "VER");
  res.json(await r.meta());
}));

API.get("/r/:key", asyncHandler(async (req, res) => {
  await getRec(req.params.key).listar(req, res);
}));

API.get("/r/:key/:id(\\d+)", asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).obtener(parseInt(req.params.id, 10)));
}));

API.post("/r/:key", asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).guardar(null, req.body || {}));
}));

API.put("/r/:key/:id(\\d+)", asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).guardar(parseInt(req.params.id, 10), req.body || {}));
}));

API.delete("/r/:key/:id(\\d+)", asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).eliminar(parseInt(req.params.id, 10)));
}));

API.post("/r/:key/:id(\\d+)/accion/:name", asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).accion(parseInt(req.params.id, 10), req.params.name, req.body || {}));
}));

API.post("/r/:key/:id(\\d+)/archivo/:campo", upload.single("archivo"), asyncHandler(async (req, res) => {
  res.json(await getRec(req.params.key).subir(parseInt(req.params.id, 10), req.params.campo, req.file));
}));

// ----------------------------------------------------------------- Procesos
class Proceso {
  constructor(key, title, modulo, accion, fields, handler, opts = {}) {
    this.key = key;
    this.title = title;
    this.modulo = modulo;
    this.accion = accion;
    this.fields = [...fields];
    this.handler = handler;
    this.intro = opts.intro || null;
    this.submit = opts.submit || "Guardar";
    this.defaults = opts.defaults || null;
    PROCESOS[key] = this;
  }
}

function getProc(key) {
  const p = PROCESOS[key];
  if (!p) throw new ApiError("Proceso no encontrado.", 404);
  return p;
}

API.get("/p/:key/meta", asyncHandler(async (req, res) => {
  const p = getProc(req.params.key);
  if (p.modulo) need(p.modulo, p.accion);
  const defs = typeof p.defaults === "function" ? await p.defaults() : (p.defaults || {});
  res.json({
    key: p.key,
    title: p.title,
    intro: p.intro,
    submit: p.submit,
    fields: await fieldMeta(p.fields),
    defaults: defs,
  });
}));

API.post("/p/:key", asyncHandler(async (req, res) => {
  const p = getProc(req.params.key);
  if (p.modulo) need(p.modulo, p.accion);
  const { data, errors } = await readBody(p.fields, req.body || {});
  if (errors.length) throw new ApiError(errors.join(" "));
  try {
    const msg = await p.handler(data);
    res.json({ ok: true, mensaje: msg || "Operación realizada." });
  } catch (e) {
    if (e instanceof ApiError || isMySqlError(e)) throw e;
    throw new ApiError(e.message || String(e));
  }
}));

// ----------------------------------------------------------------- Manejador de errores de la API
function apiErrorHandler(err, req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: err.msg });
  }
  if (err && err.name === "MulterError") {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "El archivo supera el máximo de 8 MB." });
    }
    return res.status(400).json({ error: err.message });
  }
  if (isMySqlError(err)) {
    const status = isDbConnError(err) ? 503 : 400;
    return res.status(status).json({ error: errMsg(err) });
  }
  console.error("[CIP API Error]", err);
  return res.status(500).json({ error: "Error interno del servidor: " + (err.message || String(err)) });
}

module.exports = {
  API,
  RECURSOS,
  PROCESOS,
  Recurso,
  Proceso,
  asyncHandler,
  emitirToken,
  cargarUsuario,
  getUser,
  getPerms,
  can,
  need,
  apiErrorHandler,
};
