"use strict";
/** Configuración del sistema. Edite aquí, use un archivo .env o variables de entorno CIP_*. */
const fs = require("fs");
const path = require("path");

const BASE_DIR = __dirname;
const envPath = path.join(BASE_DIR, ".env");

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

module.exports = {
  // ---- Capa 3: MySQL (base cip_cdm creada en su servidor MySQL) ----
  DB_HOST: process.env.CIP_DB_HOST || process.env.DB_HOST || "localhost",
  DB_PORT: parseInt(process.env.CIP_DB_PORT || process.env.DB_PORT || "3306", 10),
  DB_USER: process.env.CIP_DB_USER || process.env.DB_USER || "root",
  DB_PASSWORD: process.env.CIP_DB_PASSWORD ?? process.env.DB_PASSWORD ?? "",
  DB_NAME: process.env.CIP_DB_NAME || process.env.DB_NAME || "cip_cdm",

  // ---- Capa 2: servidor ----
  HOST: process.env.CIP_HOST || "127.0.0.1",
  PORT: parseInt(process.env.CIP_PORT || process.env.PORT || "5000", 10),
  SECRET_KEY: process.env.CIP_SECRET_KEY || "cambie-esta-clave-secreta-en-produccion",
  TOKEN_HORAS: 12, // duración de la sesión (token)
  PASSWORD_INICIAL: process.env.CIP_PASSWORD_INICIAL || "cip2026",
  UPLOAD_DIR: path.join(BASE_DIR, "uploads"),
  BACKUP_DIR: path.join(BASE_DIR, "backups"),
  CLIENTE_DIR: path.join(BASE_DIR, "cliente"), // Capa 1 (archivos estáticos)
  MAX_CONTENT_LENGTH: 8 * 1024 * 1024,

  // ---- Institución ----
  INSTITUCION: "COLEGIO DE INGENIEROS DEL PERÚ",
  SEDE_INSTITUCION: "Consejo Departamental de Moquegua",
  CIUDAD: "Moquegua",
};
