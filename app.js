"use strict";
/** Arranque del Sistema Integral del CIP · CD Moquegua.
 *
 * Arquitectura de tres capas (cliente-servidor):
 *   Capa 1  cliente/    Presentación: aplicación web (HTML + JavaScript) que corre en el navegador.
 *   Capa 2  servidor/   Lógica de negocio: monolito modular con API REST (HTTPS/JSON) en Node.js.
 *   Capa 3  datos/      MySQL «cip_cdm» + respaldo.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const config = require("./config");
const { API, apiErrorHandler } = require("./servidor/nucleo");

// Cargar módulos de negocio (cada uno registra sus recursos y rutas en la API)
const seguridad = require("./servidor/seguridad");
require("./servidor/colegiados");
require("./servidor/caja");
require("./servidor/tramite");
require("./servidor/biblioteca_inventario");
require("./servidor/reportes");

function createApp() {
  const app = express();
  app.set("trust proxy", true);

  for (const dir of [
    config.UPLOAD_DIR,
    config.BACKUP_DIR,
    path.join(config.UPLOAD_DIR, "fotos"),
    path.join(config.UPLOAD_DIR, "expedientes"),
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  app.use(express.json({ limit: "8mb" }));
  app.use("/cliente", express.static(config.CLIENTE_DIR));

  API.get("/salud", (req, res) => {
    res.json({ ok: true });
  });

  app.use("/api/v1", API);
  app.use("/api/v1", (req, res) => {
    res.status(404).json({ error: "Recurso no encontrado." });
  });
  app.use("/api/v1", apiErrorHandler);

  app.get("/", (req, res) => {
    res.sendFile(path.join(config.CLIENTE_DIR, "index.html"));
  });

  return app;
}

const app = createApp();

if (require.main === module) {
  (async () => {
    try {
      await seguridad.inicializarClaves();
    } catch (ex) {
      console.log("[CIP] ATENCIÓN: no se pudo conectar a MySQL:", ex.message || ex);
      console.log("[CIP] Revise el archivo .env o config.js y verifique que su base de datos MySQL esté activa.");
    }

    app.listen(config.PORT, config.HOST, () => {
      console.log(`[CIP] Servidor iniciado en http://${config.HOST}:${config.PORT}`);
    });
  })();
}

module.exports = { app, createApp };
