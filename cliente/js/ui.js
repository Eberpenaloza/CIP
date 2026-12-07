/* Capa 1 · Presentación — componentes de interfaz (sin librerías externas). */
"use strict";

/** Constructor de elementos DOM. Los textos se insertan como texto (sin riesgo de XSS). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k === "checked" || k === "disabled" || k === "selected" || k === "required" || k === "readOnly") el[k] = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) return c.forEach(add);
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

const $app = () => document.getElementById("app");
const logoCip = () => h("img", { src: "/cliente/img/logo-cip.jpg", alt: "Logo CIP", class: "logo" });

/* ---------- formato ---------- */
function fecha(v) {
  if (!v) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(v));
  if (!m) return String(v);
  return `${m[3]}/${m[2]}/${m[1]}` + (m[4] ? ` ${m[4]}:${m[5]}` : "");
}
function money(v) {
  const n = Number(v);
  return isNaN(n) ? (v ?? "") : n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function celda(v, kind) {
  if (v === null || v === undefined) return "";
  if (kind === "money") return money(v);
  if (kind === "int") return String(Math.trunc(Number(v)));
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(v)) return fecha(v);
  return String(v);
}
function badge(v) {
  const c = String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "-");
  return h("span", { class: "badge b-" + c }, v);
}
const hoy = () => new Date().toISOString().slice(0, 10);

/* ---------- avisos ---------- */
function aviso(msg, tipo = "ok") {
  let box = document.getElementById("avisos");
  if (!box) { box = h("div", { id: "avisos", class: "avisos" }); document.body.appendChild(box); }
  const el = h("div", { class: "flash " + tipo }, msg);
  box.appendChild(el);
  setTimeout(() => el.remove(), tipo === "err" ? 9000 : 4500);
  if (tipo === "err") window.scrollTo({ top: 0, behavior: "smooth" });
}
const errAviso = (e) => aviso(e.message || String(e), "err");

/** Ejecuta una acción async mostrando el resultado como aviso. Devuelve true si salió bien. */
async function ejecutar(fn, okMsg) {
  try {
    const r = await fn();
    const msg = (r && r.mensaje) || okMsg;
    if (msg) aviso(msg, "ok");
    return r || true;
  } catch (e) { errAviso(e); return false; }
}

/* ---------- selector de colegiados (datalist compartido) ---------- */
let _colegiados = null;
async function datalistColegiados() {
  let dl = document.getElementById("dl_colegiados");
  if (!dl) { dl = h("datalist", { id: "dl_colegiados" }); document.body.appendChild(dl); }
  if (_colegiados === null) {
    try { _colegiados = (await Api.get("/colegiados/selector")).items; } catch (e) { _colegiados = []; }
    _colegiados.forEach(t => dl.appendChild(h("option", { value: t })));
  }
}

/* ---------- formularios ---------- */
/** Crea un formulario a partir de la definición de campos del servidor.
 *  opts: {valores, onSubmit(valores, archivos), submit, cancel, filtro, clase} */
function crearFormulario(campos, opts = {}) {
  const valores = opts.valores || {};
  const refs = {};
  const archivos = {};
  const filtro = !!opts.filtro;
  const hijos = campos.map(f => {
    const t = f.type || "text";
    if (t === "section") return h("h3", { class: "section wide" }, f.label);
    if (t === "checkgroup") {
      const sel = valores[f.name] || [];
      const cbs = f.opts.map(([val, lab]) => {
        const cb = h("input", { type: "checkbox", value: val, checked: sel.map(String).includes(String(val)) });
        return h("label", { class: "chk" }, cb, " ", lab);
      });
      refs[f.name] = () => cbs.map(l => l.firstChild).filter(c => c.checked).map(c => c.value);
      return h("fieldset", { class: "wide checks" }, h("legend", null, f.label), cbs);
    }
    if (t === "checkbox") {
      const cb = h("input", { type: "checkbox", checked: [1, true, "1"].includes(valores[f.name]) });
      refs[f.name] = () => cb.checked;
      return h("label", { class: "fld chkline" }, cb, h("span", null, f.label));
    }
    let input;
    const v = valores[f.name];
    if (t === "select") {
      input = h("select", { required: f.required },
        h("option", { value: "" }, f.blank || (f.required ? "— Seleccione —" : (filtro ? "— Todos —" : "— Ninguno —"))),
        f.opts.map(([val, lab]) => h("option", { value: val, selected: v !== undefined && v !== null && String(v) === String(val) }, lab)));
    } else if (t === "textarea") {
      input = h("textarea", { rows: f.rows || 3, required: f.required }); input.value = v ?? "";
    } else if (t === "file") {
      input = h("input", { type: "file", accept: f.accept || "" });
      input.addEventListener("change", () => { archivos[f.name] = input.files[0] || null; });
    } else if (t === "colpick") {
      input = h("input", { type: "text", list: "dl_colegiados", autocomplete: "off", required: f.required,
        placeholder: "Escriba N° CIP, DNI o apellido y elija…", value: v ?? "" });
    } else {
      const tipo = { number: "number", date: "date", email: "email", password: "password", datetime: "datetime-local" }[t] || "text";
      input = h("input", { type: tipo, required: f.required, maxlength: f.maxlength, placeholder: f.placeholder,
        step: t === "number" ? (f.step || "0.01") : null, min: f.min, readOnly: f.readonly, autocomplete: tipo === "password" ? "new-password" : "off" });
      input.value = v ?? "";
    }
    if (t !== "file") refs[f.name] = () => input.value;
    return h("label", { class: "fld" + ((t === "textarea" || f.wide) ? " wide" : "") },
      h("span", null, f.label, f.required ? h("b", { class: "req" }, " *") : null), input, f.help ? h("small", null, f.help) : null);
  });
  if (campos.some(f => f.type === "colpick")) datalistColegiados();

  const recoger = () => Object.fromEntries(Object.entries(refs).map(([k, fn]) => [k, fn()]));
  const form = h("form", { class: opts.clase || "card form grid", onsubmit: async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button.primary");
    if (btn) btn.disabled = true;
    try { await opts.onSubmit(recoger(), archivos); } finally { if (btn) btn.disabled = false; }
  } }, hijos,
    h("div", { class: "wide fbtn" }, h("button", { class: "btn primary", type: "submit" }, opts.submit || "Guardar"),
      opts.cancel ? h("a", { class: "btn", href: opts.cancel }, "Cancelar") : null,
      opts.limpiar ? h("a", { class: "btn", href: opts.limpiar }, "Limpiar") : null));
  return form;
}

/* ---------- tablas ---------- */
function tabla(columnas, filas, acciones) {
  return h("div", { class: "card tablewrap" }, h("table", null,
    h("thead", null, h("tr", null, columnas.map(c => h("th", { class: ["money", "int"].includes(c.kind) ? "num" : "" }, c.label)), acciones ? h("th") : null)),
    h("tbody", null, filas.length ? filas.map(r => h("tr", null,
      columnas.map(c => h("td", { class: ["money", "int"].includes(c.kind) ? "num" : "" },
        c.kind === "badge" ? badge(r[c.key]) : celda(r[c.key], c.kind))),
      acciones ? h("td", { class: "acts" }, acciones(r)) : null))
      : h("tr", null, h("td", { colspan: columnas.length + (acciones ? 1 : 0), class: "empty" }, "Sin registros.")))));
}

function boton(texto, onclick, cls = "") { return h("button", { class: "link " + cls, type: "button", onclick }, texto); }
function enlace(texto, href, cls = "") { return h("a", { class: "link " + cls, href }, texto); }
function totales(lista) {
  return lista && lista.length ? h("div", { class: "totals" }, lista.map(([l, v]) => h("div", null, h("small", null, l), h("b", null, v)))) : null;
}
function desplegable(titulo, ...contenido) { return h("details", { class: "box" }, h("summary", null, titulo), contenido); }
