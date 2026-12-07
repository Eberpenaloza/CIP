/* Capa 1 · Presentación — cliente HTTP de la API REST (HTTPS · JSON · token Bearer). */
"use strict";

class ApiError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

const Api = {
  base: "/api/v1",
  token: sessionStorage.getItem("cip_token"),
  user: JSON.parse(sessionStorage.getItem("cip_user") || "null"),

  setSession(token, user) {
    this.token = token; this.user = user;
    sessionStorage.setItem("cip_token", token);
    sessionStorage.setItem("cip_user", JSON.stringify(user));
  },
  clear() {
    this.token = null; this.user = null;
    sessionStorage.removeItem("cip_token"); sessionStorage.removeItem("cip_user");
  },
  qs(params) {
    const p = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (Array.isArray(v)) v.forEach(x => p.append(k, x));
      else if (v !== undefined && v !== null && v !== "") p.append(k, v);
    });
    const s = p.toString();
    return s ? "?" + s : "";
  },
  async request(method, path, { body, params, form, raw } = {}) {
    const headers = {};
    if (this.token) headers["Authorization"] = "Bearer " + this.token;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    let r;
    try {
      r = await fetch(this.base + path + this.qs(params), { method, headers, body: payload });
    } catch (e) {
      throw new ApiError("No hay conexión con el servidor.", 0);
    }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && this.token) { this.clear(); location.hash = "#/login"; }
      throw new ApiError(j.error || ("Error " + r.status), r.status);
    }
    return raw ? r : r.json();
  },
  get(path, params) { return this.request("GET", path, { params }); },
  post(path, body) { return this.request("POST", path, { body: body || {} }); },
  put(path, body) { return this.request("PUT", path, { body: body || {} }); },
  del(path) { return this.request("DELETE", path); },
  upload(path, file) {
    const fd = new FormData(); fd.append("archivo", file);
    return this.request("POST", path, { form: fd });
  },

  /** Descarga/abre un archivo protegido (PDF, Excel, adjunto) usando el token. */
  async abrir(path, params, nombre) {
    const win = window.open("", "_blank");           // se abre antes para evitar el bloqueo de ventanas
    try {
      const r = await this.request("GET", path, { params, raw: true });
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const esPdf = (r.headers.get("Content-Type") || "").includes("pdf") && !(r.headers.get("Content-Disposition") || "").includes("attachment");
      if (esPdf && win) { win.location = url; return; }
      if (win) win.close();
      const a = document.createElement("a");
      const cd = r.headers.get("Content-Disposition") || "";
      const m = /filename="?([^";]+)"?/.exec(cd);
      a.href = url; a.download = nombre || (m ? m[1] : "archivo");
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (win) win.close();
      throw e;
    }
  },
  /** Devuelve un object URL para mostrar imágenes protegidas (fotos). */
  async imagen(rutaRelativa) {
    const r = await this.request("GET", "/archivo/" + rutaRelativa, { raw: true });
    return URL.createObjectURL(await r.blob());
  },
};

/** ¿El usuario tiene este permiso? (el administrador tiene todos) */
function can(modulo, accion = "VER") {
  const u = Api.user;
  if (!u) return false;
  return u.admin || u.permisos.some(p => p[0] === modulo && p[1] === accion);
}
