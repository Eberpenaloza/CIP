"use strict";
/** Copia de seguridad de la base de datos.
 *
 * Uso desde consola (también sirve para el Programador de tareas / cron):
 *     node datos/respaldo.js
 * Genera backups/cip_cdm_AAAAMMDD_HHMMSS.sql
 */
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const mysql = require("mysql2/promise");
const config = require("../config");

function pad2(n) {
  return String(n).padStart(2, "0");
}

function stampNow() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function formattedNow() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function runMysqldump(cfg, ruta) {
  return new Promise((resolve) => {
    const env = { ...process.env, MYSQL_PWD: cfg.DB_PASSWORD || "" };
    const args = [
      "-h", cfg.DB_HOST,
      "-P", String(cfg.DB_PORT),
      "-u", cfg.DB_USER,
      "--routines",
      "--triggers",
      "--single-transaction",
      "--default-character-set=utf8mb4",
      `--result-file=${ruta}`,
      cfg.DB_NAME,
    ];
    execFile("mysqldump", args, { env, timeout: 300000 }, (err) => {
      if (!err && fs.existsSync(ruta) && fs.statSync(ruta).size > 0) {
        resolve(true);
      } else {
        try {
          if (fs.existsSync(ruta)) fs.unlinkSync(ruta);
        } catch (_) {}
        resolve(false);
      }
    });
  });
}

async function dumpJs(cfg, ruta) {
  const conn = await mysql.createConnection({
    host: cfg.DB_HOST,
    port: cfg.DB_PORT,
    user: cfg.DB_USER,
    password: cfg.DB_PASSWORD,
    database: cfg.DB_NAME,
    charset: "utf8mb4",
    dateStrings: true,
  });
  try {
    const lines = [
      `-- Respaldo de datos de ${cfg.DB_NAME} · ${formattedNow()}`,
      "-- Restaurar sobre una base de datos con la estructura del sistema (contiene solo los datos).",
      "SET NAMES utf8mb4;",
      "SET FOREIGN_KEY_CHECKS=0;",
    ];
    const [tableRows] = await conn.query("SHOW FULL TABLES WHERE Table_type='BASE TABLE'");
    const tables = tableRows.map((r) => Object.values(r)[0]);
    for (const t of tables) {
      const [rows] = await conn.query(`SELECT * FROM \`${t}\``);
      lines.push(`\n-- ${t} (${rows.length} filas)\nDELETE FROM \`${t}\`;`);
      for (const r of rows) {
        const keys = Object.keys(r);
        const cols = keys.map((c) => `\`${c}\``).join(",");
        const vals = keys.map((c) => (r[c] === null || r[c] === undefined ? "NULL" : conn.escape(r[c]))).join(",");
        lines.push(`INSERT INTO \`${t}\` (${cols}) VALUES (${vals});`);
      }
    }
    lines.push("\nSET FOREIGN_KEY_CHECKS=1;\n");
    fs.writeFileSync(ruta, lines.join("\n"), "utf8");
  } finally {
    await conn.end();
  }
}

async function generarRespaldo(cfg = config) {
  fs.mkdirSync(cfg.BACKUP_DIR, { recursive: true });
  const nombre = `${cfg.DB_NAME}_${stampNow()}.sql`;
  const ruta = path.join(cfg.BACKUP_DIR, nombre);

  const okDump = await runMysqldump(cfg, ruta);
  if (okDump) {
    return { ruta, metodo: "mysqldump (estructura + datos)" };
  }
  await dumpJs(cfg, ruta);
  return { ruta, metodo: "exportación de datos (SQL)" };
}

if (require.main === module) {
  generarRespaldo(config)
    .then(({ ruta, metodo }) => {
      console.log("Respaldo generado:", ruta, "-", metodo);
      process.exit(0);
    })
    .catch((err) => {
      console.error("Error al generar respaldo:", err.message || err);
      process.exit(1);
    });
}

module.exports = { generarRespaldo };
