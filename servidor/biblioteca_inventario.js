"use strict";
/** Módulo de negocio · Biblioteca e inventario. */
const { audit, executeRc, scalar } = require("../datos/conexion");
const { Recurso, getUser } = require("./nucleo");
const { addDaysIso, money, todayIso } = require("./util");

new Recurso({
  key: "libro",
  title: "Libros",
  singular: "Libro",
  modulo: "BIBLIOTECA",
  table: "libro",
  pk: "id_libro",
  fields: [
    { name: "codigo", label: "Código", required: true, maxlength: 15 },
    { name: "titulo", label: "Título", required: true, maxlength: 200, wide: true },
    { name: "autor", label: "Autor", required: true, maxlength: 120 },
    { name: "editorial", label: "Editorial", maxlength: 100 },
    { name: "anio_publicacion", label: "Año de publicación", type: "number", step: "1", min: 1000 },
    { name: "ejemplares", label: "Ejemplares", type: "number", step: "1", min: 0, required: true },
    { name: "ubicacion", label: "Ubicación (estante)", maxlength: 60 },
  ],
  columns: [
    ["codigo", "Código"], ["titulo", "Título"], ["autor", "Autor"], ["editorial", "Editorial"],
    ["anio_publicacion", "Año"], ["ejemplares", "Ejemplares", "int"],
    ["disponibles", "Disponibles", "int"], ["ubicacion", "Ubicación"],
  ],
  select:
    "SELECT l.*, l.ejemplares-(SELECT COUNT(*) FROM prestamo p WHERE p.id_libro=l.id_libro AND p.estado='PRESTADO') AS disponibles FROM libro l {where}",
  order: "l.titulo",
  defaults: { ejemplares: 1 },
  filters: [
    {
      name: "q", label: "Buscar (título, autor, código)", like: true, wide: true,
      sql: "(l.titulo LIKE ? OR l.autor LIKE ? OR l.codigo LIKE ?)",
    },
  ],
});

async function prestamoBefore(d) {
  const disp = Number(await scalar(
    "SELECT l.ejemplares-(SELECT COUNT(*) FROM prestamo p WHERE p.id_libro=l.id_libro AND p.estado='PRESTADO') " +
    "FROM libro l WHERE l.id_libro=?",
    [d.id_libro],
    0
  ));
  if (disp <= 0) {
    throw new Error("No hay ejemplares disponibles de ese libro.");
  }
  if (d.fecha_prevista < d.fecha_prestamo) {
    throw new Error("La fecha prevista de devolución no puede ser anterior a la del préstamo.");
  }
  d.id_usuario = getUser().id_usuario;
}

async function devolver(id) {
  if (await executeRc("UPDATE prestamo SET fecha_devolucion=CURDATE(), estado='DEVUELTO' WHERE id_prestamo=? AND estado='PRESTADO'", [id])) {
    await audit("DEVOLVER", "prestamo", id, "Devolución de libro");
  }
  return "Devolución registrada.";
}

new Recurso({
  key: "prestamo",
  title: "Préstamos de libros",
  singular: "Préstamo",
  modulo: "BIBLIOTECA",
  table: "prestamo",
  pk: "id_prestamo",
  fields: [
    {
      name: "id_libro", label: "Libro", type: "select", required: true, wide: true,
      options: "SELECT l.id_libro, CONCAT(l.codigo,' · ',l.titulo,' (disp. ',l.ejemplares-(SELECT COUNT(*) FROM prestamo p WHERE p.id_libro=l.id_libro AND p.estado='PRESTADO'),')') FROM libro l ORDER BY l.titulo",
    },
    { name: "id_colegiado", label: "Colegiado", type: "colpick", required: true, wide: true },
    { name: "fecha_prestamo", label: "Fecha de préstamo", type: "date", required: true },
    { name: "fecha_prevista", label: "Fecha prevista de devolución", type: "date", required: true },
  ],
  columns: [
    ["libro", "Libro"], ["colegiado", "Colegiado"], ["fecha_prestamo", "Préstamo"],
    ["fecha_prevista", "Devolución prevista"], ["fecha_devolucion", "Devuelto el"], ["situacion", "Situación", "badge"],
  ],
  select:
    "SELECT p.*, l.titulo AS libro, CONCAT(c.ap_paterno,' ',c.ap_materno,', ',c.nombres) AS colegiado, " +
    "IF(p.estado='PRESTADO' AND p.fecha_prevista<CURDATE(),'VENCIDO',p.estado) AS situacion " +
    "FROM prestamo p JOIN libro l ON l.id_libro=p.id_libro JOIN colegiado c ON c.id_colegiado=p.id_colegiado {where}",
  order: "p.fecha_prestamo DESC, p.id_prestamo DESC",
  can_edit: false,
  before_save: prestamoBefore,
  new_label: "Registrar préstamo",
  filters: [
    {
      name: "q", label: "Colegiado o libro", like: true,
      sql: "(l.titulo LIKE ? OR CONCAT(c.ap_paterno,' ',c.ap_materno,' ',c.nombres) LIKE ?)",
    },
    {
      name: "estado", label: "Estado", type: "select",
      options: [["PRESTADO", "Prestado"], ["DEVUELTO", "Devuelto"]],
      sql: "p.estado=?",
    },
  ],
  defaults: () => ({ fecha_prestamo: todayIso(), fecha_prevista: addDaysIso(15) }),
  row_actions: [
    {
      name: "devolver", label: "Devolver", kind: "post", perm: ["BIBLIOTECA", "MODIFICAR"],
      confirm: "¿Registrar la devolución del libro?", when: (r) => r.estado === "PRESTADO", handler: devolver,
    },
  ],
});

const BIEN_ESTADOS = ["BUENO", "REGULAR", "MALO", "BAJA"];

new Recurso({
  key: "bien",
  title: "Inventario de bienes",
  singular: "Bien",
  modulo: "INVENTARIO",
  table: "bien",
  pk: "id_bien",
  fields: [
    { name: "codigo_patrimonial", label: "Código patrimonial", required: true, maxlength: 20 },
    { name: "descripcion", label: "Descripción", required: true, maxlength: 150, wide: true },
    { name: "tipo", label: "Tipo (equipo de cómputo, mobiliario…)", required: true, maxlength: 40 },
    { name: "fecha_adquisicion", label: "Fecha de adquisición", type: "date" },
    { name: "valor", label: "Valor (S/)", type: "number", min: 0, required: true },
    { name: "id_sede", label: "Sede / ubicación", type: "select", required: true, options: "SELECT id_sede, nombre FROM sede ORDER BY nombre" },
    { name: "estado", label: "Estado de conservación", type: "select", required: true, options: BIEN_ESTADOS },
    { name: "responsable", label: "Responsable / área", maxlength: 100 },
    { name: "observacion", label: "Observación", maxlength: 200, wide: true },
  ],
  columns: [
    ["codigo_patrimonial", "Código"], ["descripcion", "Descripción"], ["tipo", "Tipo"],
    ["fecha_adquisicion", "Adquirido"], ["valor", "Valor (S/)", "money"], ["sede", "Sede"],
    ["estado", "Estado", "badge"], ["responsable", "Responsable"],
  ],
  select: "SELECT b.*, s.nombre AS sede FROM bien b JOIN sede s ON s.id_sede=b.id_sede {where}",
  order: "b.codigo_patrimonial",
  filters: [
    { name: "q", label: "Buscar (código, descripción)", like: true, sql: "(b.codigo_patrimonial LIKE ? OR b.descripcion LIKE ?)" },
    { name: "id_sede", label: "Sede", type: "select", options: "SELECT id_sede, nombre FROM sede", sql: "b.id_sede=?" },
    { name: "estado", label: "Estado", type: "select", options: BIEN_ESTADOS, sql: "b.estado=?" },
    { name: "tipo", label: "Tipo", like: true, sql: "b.tipo LIKE ?" },
  ],
  defaults: { estado: "BUENO", valor: 0 },
  totals: (rows) => [
    ["Bienes", rows.length],
    ["Valor total activos (S/)", money(rows.filter((r) => r.estado !== "BAJA").reduce((s, r) => s + Number(r.valor || 0), 0))],
  ],
});
