/* Capa 1 · Presentación — vistas (pantallas). Cada vista devuelve un nodo o lista de nodos. */
"use strict";

const metaCache = {};
async function getMeta(key) {
  if (!metaCache[key]) metaCache[key] = await Api.get(`/r/${key}/meta`);
  return metaCache[key];
}
const recargar = () => window.dispatchEvent(new Event("hashchange"));
const ir = (hash) => { location.hash = hash; };
const ESTAD = ["especialidad", "capitulo", "universidad", "tipo_miembro", "habilidad", "sede"];
const ESTAD_LAB = { especialidad: "Especialidad", capitulo: "Capítulo", universidad: "Universidad", tipo_miembro: "Tipo de miembro", habilidad: "Habilidad", sede: "Por sede" };

function cabecera(titulo, ...botones) {
  return h("div", { class: "head" }, h("h1", null, titulo), h("div", { class: "btns" }, botones));
}
const btn = (txt, onclick, cls = "") => h("button", { class: "btn " + cls, type: "button", onclick }, txt);
const lnk = (txt, href, cls = "") => h("a", { class: "btn " + cls, href }, txt);

/* ============================================================ LISTADO GENÉRICO */
async function vistaLista([key], query) {
  const meta = await getMeta(key);
  const data = await Api.get(`/r/${key}`, query);
  const cols = data.columns;
  const botones = [];
  if (key.startsWith("est_")) ESTAD.forEach(k => botones.push(lnk(ESTAD_LAB[k], `#/r/est_${k}`, "est_" + k === key ? "primary" : "")));
  (meta.nav || []).forEach(n => botones.push(lnk(n.label, n.url)));
  if (!meta.key.startsWith("rep_") || true) {
    botones.push(btn("PDF", () => ejecutar(() => Api.abrir(`/r/${key}`, { ...query, fmt: "pdf" }))));
    botones.push(btn("Excel", () => ejecutar(() => Api.abrir(`/r/${key}`, { ...query, fmt: "xlsx" }))));
  }
  if (meta.can.create) botones.push(lnk("+ " + (meta.new_label || "Nuevo"), `#/r/${key}/nuevo`, "primary"));

  const nodos = [cabecera(meta.title, botones)];
  if (meta.note) nodos.push(h("p", { class: "note" }, meta.note));
  if (meta.filters.length) {
    nodos.push(crearFormulario(meta.filters, { valores: query, filtro: true, clase: "card filters", submit: "Filtrar", limpiar: `#/r/${key}`,
      onSubmit: (v) => ir(`#/r/${key}` + Api.qs(v)) }));
  }
  const acciones = (r) => (r._acc || []).map(name => {
    const id = r._id;
    if (name === "_editar") return enlace("Editar", `#/r/${key}/${id}/editar`);
    if (name === "_eliminar") return boton("Eliminar", async () => {
      if (!confirm(`¿Eliminar este registro de ${meta.singular.toLowerCase()}?`)) return;
      if (await ejecutar(() => Api.del(`/r/${key}/${id}`))) recargar();
    }, "danger");
    const a = meta.actions.find(x => x.name === name);
    if (!a) return null;
    if (a.kind === "nav") return enlace(a.label, "#/" + a.link.replace("{id}", id));
    if (a.kind === "pdf") return boton(a.label, () => ejecutar(() => Api.abrir("/" + a.pdf.replace("{id}", id))));
    return boton(a.label, async () => {
      const body = {};
      if (a.confirm && !confirm(a.confirm)) return;
      if (a.prompt) { const m = prompt(a.prompt); if (m === null || !m.trim()) return; body.obs = m.trim(); }
      if (await ejecutar(() => Api.post(`/r/${key}/${id}/accion/${name}`, body))) recargar();
    }, a.cls || "");
  });
  const tieneAcc = data.rows.some(r => (r._acc || []).length);
  nodos.push(tabla(cols, data.rows, tieneAcc ? acciones : null));
  nodos.push(h("p", { class: "muted" }, `${data.rows.length} registro(s)` + (data.truncated ? " · se muestran los primeros; use filtros o exporte para ver todo" : "") + "."));
  nodos.push(totales(data.totals));
  return nodos;
}

/* ============================================================ FORMULARIO GENÉRICO (alta / edición) */
async function vistaForm([key, id], query) {
  const meta = await getMeta(key);
  const volver = `#/r/${key}`;
  let valores = { ...(meta.defaults || {}) };
  if (id) valores = (await Api.get(`/r/${key}/${id}`)).valores;
  const titulo = id ? `Editar ${meta.singular.toLowerCase()}` : (meta.new_label || "Nuevo") + (meta.new_label && meta.new_label !== "Nuevo" ? "" : " " + meta.singular.toLowerCase());
  const form = crearFormulario(meta.fields, {
    valores, cancel: volver, submit: id ? "Guardar cambios" : (meta.new_label && meta.new_label !== "Nuevo" ? meta.new_label : "Guardar"),
    onSubmit: async (v, archivos) => {
      try {
        const r = id ? await Api.put(`/r/${key}/${id}`, v) : await Api.post(`/r/${key}`, v);
        const nid = r.id ?? id;
        for (const [campo, f] of Object.entries(archivos)) if (f) await Api.upload(`/r/${key}/${nid}/archivo/${campo}`, f);
        aviso(r.mensaje || "Registro guardado correctamente.");
        if (key === "colegiado") ir(`#/colegiado/${nid}`);
        else if (key === "expediente") ir(`#/expediente/${nid}`);
        else if (key === "certificado") { ir(volver); Api.abrir(`/certificados/${nid}/pdf`).catch(errAviso); }
        else ir(volver);
      } catch (e) { errAviso(e); }
    } });
  return [cabecera(titulo, lnk("Volver", volver)), meta.intro ? h("p", { class: "note" }, meta.intro) : null, form];
}

/* ============================================================ PROCESOS (formularios de una operación) */
async function vistaProceso([key]) {
  const m = await Api.get(`/p/${key}/meta`);
  const form = crearFormulario(m.fields, { valores: m.defaults, submit: m.submit, cancel: "#/",
    onSubmit: async (v) => {
      try { const r = await Api.post(`/p/${key}`, v); aviso(r.mensaje); ir(key === "clave" ? "#/" : "#/r/colegiado"); }
      catch (e) { errAviso(e); }
    } });
  return [cabecera(m.title, lnk("Volver", "#/")), m.intro ? h("p", { class: "note" }, m.intro) : null, form];
}

/* ============================================================ PANEL PRINCIPAL */
async function vistaInicio() {
  const d = await Api.get("/dashboard");
  const k = d.kpi;
  const kpi = (t, v, cls = "") => h("div", { class: "kpi " + cls }, h("small", null, t), h("b", null, v));
  return [
    cabecera("Panel principal", h("span", { class: "muted" }, fecha(hoy()))),
    h("div", { class: "kpis" }, [
      kpi("Colegiados (con registro)", k.colegiados), kpi("Hábiles", k.habiles, "g"), kpi("Inhábiles", k.inhabiles, "r"),
      kpi("Colegiaturas en trámite", k.tramite, "y"), kpi("Ingresos del mes (S/)", money(k.ing_mes), "g"), kpi("Gastos del mes (S/)", money(k.gas_mes), "r"),
      kpi("Deuda pendiente (S/)", money(k.deuda), "y"), kpi("Certificados del mes", k.cert_mes), kpi("Expedientes en trámite", k.exp_pend, "y"),
      kpi("Libros prestados", k.prestados)]),
    h("div", { class: "two" }, [
      h("div", { class: "card" }, h("h2", null, "Expedientes en trámite"), h("table", null,
        h("thead", null, h("tr", null, ["N°", "Asunto", "Oficina", "Prioridad"].map(t => h("th", null, t)))),
        h("tbody", null, d.expedientes.length ? d.expedientes.map(e => h("tr", null,
          h("td", null, enlace(e.nro_expediente, `#/expediente/${e.id}`)), h("td", null, (e.asunto || "").slice(0, 60)), h("td", null, e.oficina_actual), h("td", null, e.prioridad)))
          : h("tr", null, h("td", { colspan: 4, class: "empty" }, "Sin expedientes pendientes."))))),
      h("div", { class: "card" }, h("h2", null, "Últimos movimientos de caja"), h("table", null,
        h("thead", null, h("tr", null, [["Fecha"], ["Detalle"], ["Monto", "num"], ["Estado"]].map(t => h("th", { class: t[1] || "" }, t[0])))),
        h("tbody", null, d.movimientos.length ? d.movimientos.map(m => h("tr", null,
          h("td", null, fecha(m.fecha)), h("td", null, (m.detalle || "").slice(0, 45)),
          h("td", { class: "num" }, (m.tipo_operacion === "INGRESO" ? "+ " : "− ") + money(m.monto)), h("td", null, badge(m.estado))))
          : h("tr", null, h("td", { colspan: 4, class: "empty" }, "Sin movimientos.")))))]),
  ];
}

/* ============================================================ FICHA DEL COLEGIADO */
async function vistaColegiado([id]) {
  const d = await Api.get(`/colegiados/${id}/ficha`);
  const c = d.colegiado, p = d.permisos, cat = d.catalogos, r = d.resumen;
  const post = (path, body, ok) => ejecutar(() => Api.post(path, body), ok).then(x => { if (x) recargar(); return x; });
  const dato = (t, v) => h("div", null, h("small", null, t), h("b", null, v || "—"));
  const img = h("div", { class: "noimg" }, "Sin foto");
  if (c.foto_ruta) Api.imagen(c.foto_ruta).then(u => { img.replaceWith(h("img", { src: u, alt: "Foto" })); }).catch(() => {});
  const doc = (t, tipo) => btn(t, () => ejecutar(() => Api.abrir(`/colegiados/${id}/doc/${tipo}`)), "sm");

  const sit = c.situacion;
  const ficha = h("div", { class: "card" }, h("div", { class: "profile" }, img, h("div", { style: "flex:1;min-width:260px" },
    h("p", { style: "margin:0 0 10px" }, badge(sit), " ", h("span", { class: "badge" }, c.tipo_miembro),
      c.hab_fecha ? h("small", { class: "muted" }, ` desde ${fecha(c.hab_fecha)}${c.hab_motivo ? " · " + c.hab_motivo : ""}`) : null),
    h("div", { class: "dl" }, [
      dato("N° registro CIP", c.reg_cip || "En trámite"), dato("DNI / RUC", c.dni + (c.ruc ? " / " + c.ruc : "")), dato("Sede", c.sede),
      dato("Especialidad", c.especialidad), dato("Capítulo", c.capitulo), dato("Universidad", c.universidad),
      dato("Fecha de incorporación", fecha(c.fecha_incorporacion)), dato("Nacimiento", fecha(c.fecha_nacimiento) + (c.lugar_nacimiento ? " · " + c.lugar_nacimiento : "")),
      dato("Estado civil · Género", `${c.estado_civil} · ${c.sexo === "M" ? "Masculino" : "Femenino"}`), dato("Celular / Teléfono", [c.celular, c.telefono_fijo].filter(Boolean).join(" / ")),
      dato("Correo", c.correo), dato("Dirección", [c.direccion, c.distrito].filter(Boolean).join(", ")),
      dato("Título", `${c.forma_titulo || "—"} · ${fecha(c.fecha_titulo)}`), dato("Trabajo de titulación", c.trabajo_titulo)]))),
    h("hr", { style: "border:0;border-top:1px solid var(--line);margin:14px 0" }),
    h("div", { class: "btns" }, [
      h("strong", { style: "align-self:center" }, "Imprimir:"), doc("FUR-C", "fur-c"), doc("Ficha carnet", "carnet"),
      !c.reg_cip ? doc("Constancia de trámite de colegiatura", "constancia-tramite") : doc("Constancia de no adeudo", "no-adeudo"),
      !c.reg_cip && p.modificar ? btn("Aprobar colegiatura", async () => { if (confirm("¿Aprobar la colegiatura y asignar el siguiente N° de registro CIP?")) await post(`/colegiados/${id}/aprobar`); }, "sm primary") : null,
      p.modificar ? lnk("Editar datos", `#/r/colegiado/${id}/editar`, "sm") : null,
      p.eliminar ? btn("Eliminar", async () => {
        if (!confirm("¿Eliminar definitivamente este colegiado?")) return;
        if (await ejecutar(() => Api.del(`/r/colegiado/${id}`))) ir("#/r/colegiado");
      }, "sm red") : null]));

  const bloques = [cabecera(`${c.ap_paterno} ${c.ap_materno}, ${c.nombres}`, lnk("← Colegiados", "#/r/colegiado")), ficha];

  // ---- habilidad
  if (c.reg_cip) {
    const nueva = c.habilidad === "HABIL" ? "DESHABILITAR" : "HABILITAR";
    const motivos = nueva === "HABILITAR" ? [["REGULARIZACION", "Regularización"], ["CUOTAS", "Pago de cuotas"], ["MULTA", "Pago de multa"], ["SANCION_ETICA", "Levantamiento de sanción ética"]]
      : [["CUOTAS", "Deuda de cuotas"], ["MULTA", "Multa"], ["SANCION_ETICA", "Sanción del Tribunal de Ética"], ["REGULARIZACION", "Regularización"]];
    const sec = [h("h2", null, "Habilitar / deshabilitar")];
    if (p.modificar && c.tipo_miembro !== "FALLECIDO") {
      sec.push(crearFormulario([
        { name: "motivo", label: "Motivo", type: "select", required: true, opts: motivos },
        { name: "fecha_acto", label: "Fecha del acto", type: "date", required: true },
        { name: "observacion", label: "Observación", maxlength: 150 }],
        { valores: { fecha_acto: hoy() }, clase: "grid", submit: nueva === "HABILITAR" ? "Habilitar" : "Deshabilitar",
          onSubmit: (v) => post(`/colegiados/${id}/habilidad`, { ...v, accion: nueva }) }));
    }
    sec.push(h("h2", { style: "margin-top:14px" }, "Historial de habilidad"),
      tabla([{ key: "fecha_acto", label: "Fecha del acto" }, { key: "accion", label: "Acción", kind: "badge" }, { key: "motivo", label: "Motivo" },
             { key: "usuario", label: "Registró" }, { key: "observacion", label: "Observación" }], d.historial));
    bloques.push(h("div", { class: "card" }, sec));
  }

  // ---- deudas y pagos
  const formasPago = ["EFECTIVO", "DEPOSITO", "TRANSFERENCIA", "CHEQUE"];
  const cobrar = (dd) => {
    const items = [];
    if (d.permisos.cobrar) items.push(desplegable("Cobrar", crearFormulario([
      { name: "id_tipo_comprobante", label: "Comprobante", type: "select", required: true, opts: cat.comprobantes.map(x => [x.id, x.nombre]) },
      { name: "nro_comprobante", label: "N° comprobante", required: true, maxlength: 20 },
      { name: "forma_pago", label: "Forma de pago", type: "select", required: true, opts: formasPago.map(x => [x, x]) }],
      { valores: { forma_pago: "EFECTIVO" }, clase: "grid", submit: `Registrar pago · S/ ${money(dd.importe)}`,
        onSubmit: (v) => post(`/colegiados/deudas/${dd.id_deuda}/pagar`, v) })));
    if (p.anular_deuda) items.push(boton("Anular", async () => { if (confirm("¿Anular esta deuda?")) await post(`/colegiados/deudas/${dd.id_deuda}/anular`); }, "danger"));
    return items;
  };
  const tdDeudas = tabla([{ key: "concepto", label: "Concepto" }, { key: "periodo", label: "Periodo" }, { key: "fecha_vencimiento", label: "Vence" },
    { key: "dias_atraso", label: "Días de atraso", kind: "int" }, { key: "importe", label: "Importe", kind: "money" }], d.deudas, cobrar);
  const secDeudas = [h("h2", null, "Consulta de pagos y deudas"),
    totales([["Deuda total a la fecha", "S/ " + money(r.total)], ["De la cual vencida", "S/ " + money(r.vencido)], ["Conceptos pendientes", r.pendientes]]), tdDeudas];
  if (d.permisos.cobrar && c.reg_cip) {
    secDeudas.push(desplegable("+ Registrar una deuda (cuota, multa u otro)", crearFormulario([
      { name: "id_concepto", label: "Concepto", type: "select", required: true, opts: cat.conceptos.map(x => [x.id, `${x.nombre} (S/ ${money(x.importe_ref)})`]) },
      { name: "periodo", label: "Periodo (AAAA-MM)", maxlength: 7, placeholder: hoy().slice(0, 7) },
      { name: "fecha_vencimiento", label: "Fecha de vencimiento", type: "date", required: true },
      { name: "importe", label: "Importe (vacío = referencia)", type: "number" }],
      { valores: { fecha_vencimiento: hoy() }, clase: "grid", submit: "Registrar deuda", onSubmit: (v) => post(`/colegiados/${id}/deudas`, v) })));
  }
  secDeudas.push(h("h2", { style: "margin-top:16px" }, "Historial de pagos"),
    tabla([{ key: "fecha", label: "Fecha" }, { key: "detalle", label: "Detalle" }, { key: "comprobante", label: "Comprobante" }, { key: "nro_comprobante", label: "N°" },
           { key: "forma_pago", label: "Forma" }, { key: "monto", label: "Importe", kind: "money" }, { key: "estado", label: "Estado", kind: "badge" }], d.pagos));
  bloques.push(h("div", { class: "card" }, secDeudas));

  // ---- familia
  const secFam = [h("h2", null, "Cónyuge, hijos y beneficiarios"), tabla([
    { key: "parentesco", label: "Parentesco" }, { key: "nombre", label: "Nombre" }, { key: "sexo", label: "Sexo" }, { key: "fecha_nacimiento", label: "Nacimiento" },
    { key: "dni", label: "DNI" }, { key: "benef", label: "Beneficiario" }],
    d.familiares.map(f => ({ ...f, benef: f.es_beneficiario ? `Sí · ${f.porcentaje}%` : "No" })),
    p.modificar ? (f) => boton("Quitar", async () => { if (confirm("¿Eliminar este familiar?")) { if (await ejecutar(() => Api.del(`/colegiados/familiares/${f.id_familiar}`))) recargar(); } }, "danger") : null)];
  if (r.beneficiarios) secFam.push(h("p", { class: "muted" }, `Porcentaje total asignado a beneficiarios: ${r.beneficiarios}%`));
  if (p.modificar) secFam.push(desplegable("+ Agregar cónyuge, hijo o beneficiario (carta declaratoria)", crearFormulario([
    { name: "parentesco", label: "Parentesco", type: "select", required: true, opts: ["CONYUGE", "HIJO", "PADRE", "MADRE", "HERMANO", "OTRO"].map(x => [x, x]) },
    { name: "nombre", label: "Nombre completo", required: true, maxlength: 120 },
    { name: "sexo", label: "Sexo", type: "select", required: true, opts: [["M", "Masculino"], ["F", "Femenino"]] },
    { name: "fecha_nacimiento", label: "Fecha de nacimiento", type: "date" }, { name: "dni", label: "DNI", maxlength: 12 },
    { name: "es_beneficiario", label: "Es beneficiario", type: "checkbox" },
    { name: "porcentaje", label: "Porcentaje (si es beneficiario)", type: "number", min: 0.01 }],
    { clase: "grid", submit: "Agregar", onSubmit: (v) => post(`/colegiados/${id}/familiares`, v) })));
  bloques.push(h("div", { class: "card" }, secFam));

  // ---- traslados
  const secTr = [h("h2", null, "Historial de traslados"), tabla([
    { key: "mov", label: "Movimiento" }, { key: "cd", label: "Consejo departamental" }, { key: "fecha_traslado", label: "Fecha" }, { key: "observacion", label: "Observación" }],
    d.traslados.map(t => ({ ...t, mov: t.tipo === "LLEGADA" ? "Viene (llegada)" : "Se va (salida)" })),
    p.modificar ? (t) => boton("Quitar", async () => { if (confirm("¿Eliminar este traslado?")) { if (await ejecutar(() => Api.del(`/colegiados/traslados/${t.id_traslado}`))) recargar(); } }, "danger") : null)];
  if (p.modificar) secTr.push(desplegable("+ Registrar traslado", crearFormulario([
    { name: "tipo", label: "Tipo", type: "select", required: true, opts: [["LLEGADA", "Viene de otro CD"], ["SALIDA", "Se va a otro CD"]] },
    { name: "id_cd", label: "Consejo departamental", type: "select", required: true, opts: cat.consejos.map(x => [x.id, x.nombre]) },
    { name: "fecha_traslado", label: "Fecha de traslado", type: "date", required: true }, { name: "observacion", label: "Observación", maxlength: 150 }],
    { valores: { fecha_traslado: hoy() }, clase: "grid", submit: "Registrar", onSubmit: (v) => post(`/colegiados/${id}/traslados`, v) })));
  bloques.push(h("div", { class: "card" }, secTr));
  return bloques;
}

/* ============================================================ EXPEDIENTE */
async function vistaExpediente([id]) {
  const d = await Api.get(`/tramite/${id}/seguimiento`);
  const e = d.expediente, p = d.permisos;
  const dato = (t, v) => h("div", null, h("small", null, t), h("b", null, v || "—"));
  const adj = e.documento_adjunto ? boton("Descargar adjunto", () => ejecutar(() => Api.abrir("/archivo/" + e.documento_adjunto))) : "—";
  const nodos = [
    cabecera(`Expediente ${e.nro_expediente}`, lnk("← Expedientes", "#/r/expediente"),
      btn("Seguimiento PDF", () => ejecutar(() => Api.abrir(`/tramite/${id}/seguimiento`, { fmt: "pdf" }))),
      p.modificar ? lnk("Modificar", `#/expediente/${id}/editar`) : null,
      p.eliminar ? btn("Eliminar", async () => {
        if (!confirm("¿Eliminar el expediente y todo su seguimiento?")) return;
        if (await ejecutar(() => Api.del(`/tramite/${id}`))) ir("#/r/expediente");
      }, "red") : null),
    h("div", { class: "card" }, h("div", { class: "dl" }, [
      dato("Fecha y hora de registro", fecha(e.fecha_hora)), dato("Tipo de remitente", e.tipo_remitente), dato("Remitente", e.remitente_nombre),
      dato("Tipo y N° de documento", `${e.tipo_doc} · ${e.nro_documento}`), dato("Dirigido a", e.oficina_inicial), dato("Con atención a", e.atencion_a),
      dato("Prioridad", e.prioridad), dato("Folios", String(e.folios)), dato("Registrado por", e.usuario), dato("Asunto", e.asunto),
      dato("Observación", e.observacion), h("div", null, h("small", null, "Documento adjunto"), h("b", null, adj))])),
  ];
  const mov = tabla([{ key: "nro_registro", label: "N° registro" }, { key: "fecha_recepcion", label: "Fecha y hora de recepción" }, { key: "oficina", label: "Pase a (oficina)" },
    { key: "accion", label: "Acción", kind: "badge" }, { key: "observacion", label: "Observación" }, { key: "usuario", label: "Registró" }], d.movimientos);
  const sec = [h("h2", null, "Movimientos del expediente"), mov];
  if (d.cerrado) sec.push(h("p", { class: "note" }, `El expediente está cerrado (${d.movimientos[d.movimientos.length - 1].accion}). No admite nuevos pases.`));
  else if (p.derivar) sec.push(h("details", { class: "box", open: true }, h("summary", null, "Derivar / registrar acción"), crearFormulario([
    { name: "id_oficina", label: "Pase a (oficina)", type: "select", required: true, opts: d.oficinas.map(x => [x.id, x.nombre]) },
    { name: "id_accion", label: "Acción", type: "select", required: true, opts: d.acciones.map(x => [x.id, x.nombre]) },
    { name: "observacion", label: "Observación", maxlength: 200, wide: true }],
    { clase: "grid", submit: "Registrar movimiento",
      onSubmit: async (v) => { if (await ejecutar(() => Api.post(`/tramite/${id}/derivar`, v))) recargar(); } })));
  nodos.push(h("div", { class: "card" }, sec));
  return nodos;
}

async function vistaExpedienteEditar([id]) {
  const d = await Api.get(`/tramite/${id}/editar`);
  return [cabecera("Modificar expediente", lnk("Volver", `#/expediente/${id}`)),
    crearFormulario(d.fields, { valores: d.valores, cancel: `#/expediente/${id}`, submit: "Guardar cambios",
      onSubmit: async (v, archivos) => {
        try {
          const r = await Api.put(`/tramite/${id}`, v);
          if (archivos.adjunto) await Api.upload(`/r/expediente/${id}/archivo/adjunto`, archivos.adjunto);
          aviso(r.mensaje); ir(`#/expediente/${id}`);
        } catch (e) { errAviso(e); }
      } })];
}

function vistaSeguimiento() {
  return [cabecera("Seguimiento de expediente"),
    crearFormulario([{ name: "nro", label: "N° de expediente (ej. 2026-000001 o solo 1)", required: true }],
      { clase: "card grid", submit: "Buscar", onSubmit: async (v) => {
        try { const r = await Api.get("/tramite/buscar", { nro: v.nro }); ir(`#/expediente/${r.id}`); } catch (e) { errAviso(e); }
      } })];
}

/* ============================================================ SEGURIDAD */
async function vistaPermisos([id]) {
  const d = await Api.get(`/seguridad/roles/${id}/permisos`);
  const marcados = new Set(d.actuales.map(p => p.join("|")));
  const cbs = {};
  const filas = d.modulos.map(m => h("tr", null, h("td", null, h("b", null, m)), d.acciones.map(a => {
    const cb = h("input", { type: "checkbox", checked: marcados.has(m + "|" + a) });
    cbs[m + "|" + a] = cb;
    return h("td", null, cb);
  })));
  return [cabecera(`Permisos del rol ${d.rol.nombre}`, lnk("Volver", "#/r/rol")),
    d.rol.nombre === "ADMINISTRADOR" ? h("p", { class: "note" }, "El rol ADMINISTRADOR tiene acceso total sin importar esta tabla.") : null,
    h("div", { class: "card tablewrap" }, h("table", { class: "perm" }, h("thead", null, h("tr", null, h("th", null, "Módulo"), d.acciones.map(a => h("th", null, a)))), h("tbody", null, filas)),
      h("div", { class: "fbtn", style: "padding:14px" }, btn("Guardar permisos", async () => {
        const permisos = Object.entries(cbs).filter(([, cb]) => cb.checked).map(([k]) => k.split("|"));
        if (await ejecutar(() => Api.put(`/seguridad/roles/${id}/permisos`, { permisos }))) ir("#/r/rol");
      }, "primary"))),
    h("p", { class: "muted" }, "VER = consultar · CREAR = registrar/emitir/derivar/cobrar · MODIFICAR = editar y habilitar/deshabilitar · ANULAR = anular operaciones · ELIMINAR = borrar registros.")];
}

async function vistaRespaldo() {
  const d = await Api.get("/seguridad/respaldos");
  const cont = h("div");
  const pintar = (archivos) => {
    cont.replaceChildren(tabla([{ key: "nombre", label: "Archivo" }, { key: "kb", label: "Tamaño (KB)", kind: "money" }], archivos,
      (f) => boton("Descargar", () => ejecutar(() => Api.abrir(`/seguridad/respaldos/${f.nombre}`)))));
  };
  pintar(d.archivos);
  return [cabecera("Copia de seguridad"),
    h("div", { class: "card" }, h("p", null, "Genera un archivo .sql con la base de datos completa para recuperarla ante cualquier eventualidad. Si MySQL tiene ", h("code", null, "mysqldump"), " se respalda estructura y datos; si no, se exportan todos los datos."),
      can("SEGURIDAD", "CREAR") ? btn("Generar copia de seguridad ahora", async () => {
        const r = await ejecutar(() => Api.post("/seguridad/respaldos"));
        if (r && r.archivos) pintar(r.archivos);
      }, "primary") : null,
      h("p", { class: "muted" }, "Para respaldos automáticos programe ", h("code", null, "node datos/respaldo.js"), " en el Programador de tareas de Windows o en cron.")),
    cont,
    h("div", { class: "card" }, h("h2", null, "Restauración"), h("p", null, "Con MySQL: ", h("code", null, "mysql -u root -p cip_cdm < backups/archivo.sql"),
      ". Si el respaldo es de solo datos, asegúrese de restaurarlo sobre la estructura de su base de datos en MySQL."))];
}

/* ============================================================ REPORTES, VERIFICACIÓN, LOGIN */
function vistaReportes() {
  const base = ["reg_cip", "apellidos", "nombres", "dni", "sede", "especialidad", "tipo_miembro", "habilidad"];
  const items = [
    ["Padrón general por sede", "#/r/rep_colegiados" + Api.qs({ cols: base, orden: "sede" })],
    ["Colegiados habilitados", "#/r/rep_colegiados?situacion=HABIL"], ["Colegiados no habilitados", "#/r/rep_colegiados?situacion=INHABIL"],
    ["Expedientes de colegiatura en trámite", "#/r/rep_colegiados?situacion=TRAMITE"],
    ["Colegiados (filtros combinados y datos a elegir)", "#/r/rep_colegiados"], ["Colegiados según especialidad, capítulo o universidad", "#/r/rep_colegiados"],
    ["Edad, fecha y mes de nacimiento, años de colegiado", "#/r/rep_edad"], ["Hijos de colegiados", "#/r/rep_hijos"], ["Cónyuges de colegiados", "#/r/rep_conyuge"],
    ["Beneficiarios (carta declaratoria)", "#/r/rep_beneficiarios"], ["Colegiados que se trasladaron / vinieron", "#/r/rep_traslados"],
    ["Estadística por especialidad", "#/r/est_especialidad"], ["Estadística por capítulo", "#/r/est_capitulo"], ["Estadística por universidad", "#/r/est_universidad"],
    ["Estadística por tipo de miembro", "#/r/est_tipo_miembro"], ["Estadística por estado de habilidad", "#/r/est_habilidad"], ["Padrón por sede (cantidades)", "#/r/est_sede"],
    ["Deudores (deuda por colegiado)", "#/r/rep_deudores"], ["Ejecución del presupuesto", "#/r/rep_presupuesto"],
    ["Certificados de habilidad", "#/r/certificado"], ["Movimientos de caja", "#/r/movimiento_consulta"], ["Cuadre de caja por día", "#/r/cuadre"]];
  return [cabecera("Centro de reportes"), h("p", { class: "muted" }, "Todos los reportes se pueden exportar a PDF y Excel desde su pantalla."),
    h("div", { class: "cards" }, items.map(([t, u]) => h("a", { href: u }, h("b", null, t), h("span", null, "Ver reporte →"))))];
}

async function vistaVerificar([tipo, numero]) {
  const d = await Api.get(`/publico/certificados/${tipo}/${numero}`);
  const dato = (t, v) => h("div", null, h("small", null, t), h("b", null, v || "—"));
  const caja = h("div", { class: "card", style: "max-width:560px;margin:auto" },
    h("div", { class: "brand big" }, logoCip(), h("div", null, h("b", null, "Verificación de certificado de habilidad"), h("small", null, "Colegio de Ingenieros del Perú · CD Moquegua"))));
  if (!d.encontrado) caja.appendChild(h("div", { class: "flash err" }, h("b", null, "Certificado no encontrado."), " El número consultado no existe en nuestros registros."));
  else {
    const c = d.certificado;
    caja.appendChild(h("div", { class: "flash " + (d.vigente ? "ok" : "err") }, h("b", null, d.vigente ? "CERTIFICADO VÁLIDO Y VIGENTE" : (c.estado === "ANULADO" ? "CERTIFICADO ANULADO" : "CERTIFICADO VENCIDO"))));
    caja.appendChild(h("div", { class: "dl" }, [
      dato("N° certificado", `${c.tipo}-${String(c.numero).padStart(7, "0")}`), dato("Ingeniero(a)", `${c.ap_paterno} ${c.ap_materno}, ${c.nombres}`),
      dato("Registro CIP", c.reg_cip), dato("Especialidad", c.especialidad), dato("Emitido el", fecha(c.fecha_emision)), dato("Vigente hasta", fecha(c.vigencia_hasta)),
      dato("Asunto", c.asunto), dato("Entidad", c.entidad_propietario), dato("Condición actual del colegiado", c.habilidad === "HABIL" ? "HÁBIL" : "INHÁBIL")]));
  }
  return h("div", { class: "solo" }, caja);
}

function vistaLogin(_, __, next) {
  const form = crearFormulario([
    { name: "username", label: "Usuario", required: true }, { name: "password", label: "Contraseña", type: "password", required: true }],
    { clase: "form", submit: "Ingresar", onSubmit: async (v) => {
      try {
        const r = await Api.post("/auth/login", v);
        Api.setSession(r.token, r.usuario);
        Object.keys(metaCache).forEach(k => delete metaCache[k]);
        ir("#/");
      } catch (e) { errAviso(e); }
    } });
  return h("div", { class: "solo solo-login" }, h("div", { class: "loginbox card" },
    h("div", { class: "brand big" }, logoCip(), h("div", null, h("b", null, "Sistema Integral"), h("small", null, "Colegio de Ingenieros del Perú · CD Moquegua"))), form));
}
