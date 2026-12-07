/* Capa 1 · Presentación — arranque, menú por áreas (Secretaría, Caja, Trámite, Administración) y enrutador. */
"use strict";

const MENU = [
  {
    t: "Secretaría · Colegiados y certificados", items: [
      ["Colegiados", "#/r/colegiado", "COLEGIADOS"], ["Nuevo colegiado", "#/r/colegiado/nuevo", "COLEGIADOS", "CREAR"],
      ["Certificados de habilidad", "#/r/certificado", "CERTIFICADOS"], ["Emitir certificado", "#/r/certificado/nuevo", "CERTIFICADOS", "CREAR"],
      ["Universidades", "#/r/universidad", "COLEGIADOS"], ["Especialidades", "#/r/especialidad", "COLEGIADOS"], ["Capítulos", "#/r/capitulo", "COLEGIADOS"],
      ["Sedes y comités", "#/r/sede", "COLEGIADOS"], ["Consejos departamentales", "#/r/consejo", "COLEGIADOS"]]
  },
  {
    t: "Caja · Cobros y movimientos", items: [
      ["Movimientos", "#/r/movimiento", "CAJA"], ["Registrar movimiento", "#/r/movimiento/nuevo", "CAJA", "CREAR"], ["Consulta de caja", "#/r/movimiento_consulta", "CAJA"],
      ["Cuadre de caja", "#/r/cuadre", "CAJA"], ["Generar cuotas", "#/p/generar_cuotas", "CAJA", "CREAR"], ["Extracto bancario", "#/r/extracto", "CAJA"],
      ["Cuentas bancarias", "#/r/cuenta_bancaria", "CAJA"], ["Presupuesto", "#/r/presupuesto", "CAJA"], ["Comprobantes de pago", "#/r/tipo_comprobante", "CAJA"],
      ["Conceptos de pago", "#/r/concepto_pago", "CAJA"]]
  },
  {
    t: "Trámite · Expedientes", items: [
      ["Expedientes", "#/r/expediente", "TRAMITE"], ["Registrar expediente", "#/r/expediente/nuevo", "TRAMITE", "CREAR"], ["Seguimiento", "#/seguimiento", "TRAMITE"],
      ["Oficinas", "#/r/oficina", "TRAMITE"], ["Acciones", "#/r/accion_tramite", "TRAMITE"], ["Prioridades", "#/r/prioridad", "TRAMITE"],
      ["Tipos de documento", "#/r/tipo_documento", "TRAMITE"]]
  },
  {
    t: "Administración · Reportes y seguridad", items: [
      ["Centro de reportes", "#/reportes", "REPORTES"], ["Colegiados (filtros combinados)", "#/r/rep_colegiados", "REPORTES"], ["Estadísticas", "#/r/est_especialidad", "REPORTES"],
      ["Libros", "#/r/libro", "BIBLIOTECA"], ["Préstamos", "#/r/prestamo", "BIBLIOTECA"], ["Bienes patrimoniales", "#/r/bien", "INVENTARIO"],
      ["Usuarios", "#/r/usuario", "SEGURIDAD"], ["Roles y permisos", "#/r/rol", "SEGURIDAD"], ["Auditoría", "#/r/auditoria", "SEGURIDAD"],
      ["Copia de seguridad", "#/respaldo", "SEGURIDAD"]]
  },
];

const RUTAS = [
  [/^\/login$/, vistaLogin, { publica: true, sinShell: true }],
  [/^\/verificar\/([A-Za-z])\/(\d+)$/, vistaVerificar, { publica: true, sinShell: true }],
  [/^\/$/, vistaInicio],
  [/^\/r\/([a-z_]+)$/, vistaLista],
  [/^\/r\/([a-z_]+)\/nuevo$/, vistaForm],
  [/^\/r\/([a-z_]+)\/(\d+)\/editar$/, vistaForm],
  [/^\/p\/([a-z_]+)$/, vistaProceso],
  [/^\/colegiado\/(\d+)$/, vistaColegiado],
  [/^\/expediente\/(\d+)$/, vistaExpediente],
  [/^\/expediente\/(\d+)\/editar$/, vistaExpedienteEditar],
  [/^\/seguimiento$/, vistaSeguimiento],
  [/^\/rol\/(\d+)\/permisos$/, vistaPermisos],
  [/^\/respaldo$/, vistaRespaldo],
  [/^\/reportes$/, vistaReportes],
];

function parseQuery(qs) {
  const q = {};
  new URLSearchParams(qs || "").forEach((v, k) => {
    if (k in q) q[k] = [].concat(q[k], v); else q[k] = v;
  });
  return q;
}

function pintarMenu() {
  const actual = location.hash.split("?")[0] || "#/";
  const nav = document.getElementById("menu");
  if (!nav) return;
  nav.replaceChildren(h("a", { href: "#/", class: actual === "#/" ? "on" : "" }, "Inicio"));
  MENU.forEach(sec => {
    const items = sec.items.filter(([, , m, a]) => can(m, a || "VER"));
    if (!items.length) return;
    nav.appendChild(h("details", { open: items.some(i => i[1] === actual) || null },
      h("summary", null, sec.t),
      items.map(([t, href]) => h("a", { href, class: href === actual ? "on" : "" }, t))));
  });
}

function armarShell() {
  if (document.getElementById("contenido")) return;
  $app().replaceChildren(
    h("aside", { class: "side", id: "side", onclick: (e) => { if (e.target.tagName === "A") e.currentTarget.classList.remove("open"); } },
      h("div", { class: "brand" }, logoCip(), h("div", null, h("b", null, "Sistema Integral"), h("small", null, "CD Moquegua"))),
      h("nav", { id: "menu" })),
    h("div", { class: "main" },
      h("header", { class: "top" },
        h("button", { class: "burger", type: "button", onclick: () => document.getElementById("side").classList.toggle("open") }, "☰"),
        h("div", { class: "who" }, h("span", null, Api.user.nombre, " ", h("small", null, `(${Api.user.rol})`)),
          h("a", { href: "#/p/clave" }, "Mi contraseña"),
          h("button", { class: "link", type: "button", onclick: () => { Api.clear(); Object.keys(metaCache).forEach(k => delete metaCache[k]); $app().replaceChildren(); ir("#/login"); } }, "Salir"))),
      h("main", { class: "content", id: "contenido" })));
}

async function router() {
  const raw = location.hash.slice(1) || "/";
  const [path, qs] = raw.split("?");
  const query = parseQuery(qs);
  let ruta = null, params = [];
  for (const r of RUTAS) { const m = r[0].exec(path); if (m) { ruta = r; params = m.slice(1); break; } }
  const opt = (ruta && ruta[2]) || {};
  if (!opt.publica && !Api.token) return ir("#/login");
  if (path === "/login" && Api.token) return ir("#/");
  try {
    if (!ruta) { armarShell(); pintarMenu(); document.getElementById("contenido").replaceChildren(h("div", { class: "card errbox" }, h("h1", null, "404"), h("p", null, "Página no encontrada."))); return; }
    if (opt.sinShell) {
      $app().replaceChildren(h("div", { class: "cargando" }, "Cargando…"));
      const v = await ruta[1](params, query);
      $app().replaceChildren(v);
      return;
    }
    armarShell(); pintarMenu();
    const cont = document.getElementById("contenido");
    cont.replaceChildren(h("div", { class: "cargando" }, "Cargando…"));
    const nodos = await ruta[1](params, query);
    cont.replaceChildren(...[].concat(nodos).filter(Boolean));
    window.scrollTo(0, 0);
  } catch (e) {
    if (e.status === 401) return;
    const msg = h("div", { class: "card errbox" }, h("h1", null, e.status || "Error"), h("p", null, e.message || String(e)),
      h("a", { class: "btn primary", href: "#/" }, "Inicio"));
    if (opt.sinShell) $app().replaceChildren(h("div", { class: "solo" }, msg));
    else { armarShell(); document.getElementById("contenido").replaceChildren(msg); }
  }
}

window.addEventListener("hashchange", router);
window.addEventListener("DOMContentLoaded", async () => {
  if (Api.token) {                         // validar la sesión guardada
    try { const r = await Api.get("/auth/yo"); Api.user = r.usuario; sessionStorage.setItem("cip_user", JSON.stringify(r.usuario)); }
    catch (e) { Api.clear(); }
  }
  router();
});
