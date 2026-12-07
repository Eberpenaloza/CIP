# Sistema Integral del CIP · Consejo Departamental de Moquegua

Sistema web para la gestión del Colegio de Ingenieros del Perú (CD Moquegua): colegiados y certificados, caja, trámite documentario, biblioteca e inventario, reportes y seguridad.

Construido con **Node.js + Express** y **MySQL**, bajo una **arquitectura monolítica modular en tres capas (N-capas) con modelo cliente-servidor**.

![Arquitectura](docs/Arquitectura_CIP_Capas.png)

---

## Índice

1. [Requisitos](#1-requisitos)
2. [Cómo correr el sistema](#2-cómo-correr-el-sistema)
3. [Configuración (.env)](#3-configuración-env)
4. [Arquitectura](#4-arquitectura)
5. [Organización de archivos](#5-organización-de-archivos)
6. [API REST](#6-api-rest)
7. [Roles y permisos](#7-roles-y-permisos)
8. [Seguridad](#8-seguridad)
9. [Respaldo](#9-respaldo)
10. [Solución de problemas](#10-solución-de-problemas)

---

## 1. Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Node.js | 18 o superior | Ejecutar el servidor |
| npm | incluido con Node | Instalar dependencias |
| MySQL | 8.0.16 o superior | Base de datos `cip_cdm` |
| Navegador | Chrome, Edge o Firefox actual | Usar el sistema |

La base de datos **`cip_cdm` debe existir ya en tu MySQL local** (con sus tablas, vistas, procedimientos y trigger). El sistema **no** crea ni carga la base: solo se conecta a ella.

---

## 2. Cómo correr el sistema

### Paso 1 · Verificar MySQL
Asegúrate de que el servicio de MySQL esté iniciado y que la base `cip_cdm` esté cargada.

### Paso 2 · Abrir una terminal en la carpeta del proyecto
PowerShell o CMD, por ejemplo:

```text
cd c:\Users\ID\Desktop\CIP\cip_sistema_ncapas
```

### Paso 3 · Configurar la conexión
Crea (o edita) el archivo `.env` en la raíz del proyecto, junto a `app.js`. Ver la sección [Configuración](#3-configuración-env). Lo mínimo es poner tu contraseña de MySQL en `DB_PASSWORD`.

### Paso 4 · Instalar dependencias (solo la primera vez)

```bash
npm install
```

### Paso 5 · Iniciar el servidor
Tienes tres formas, todas equivalentes:

```bash
node app.js          # directo
npm start            # mediante package.json
```

o con doble clic en **`run.bat`** (Windows) / `./run.sh` (Linux o Mac). Estos scripts ejecutan `npm install` si falta `node_modules` y luego `node app.js`.

Verás en consola:

```text
[CIP] Servidor iniciado en http://127.0.0.1:3000
```

> Si aparece `ATENCIÓN: no se pudo conectar a MySQL`, revisa `.env` (ver [Solución de problemas](#10-solución-de-problemas)).

### Paso 6 · Abrir el sistema
Entra en el navegador a la dirección que muestra la consola, normalmente:

**http://127.0.0.1:3000**

### Paso 7 · Iniciar sesión

| Usuario | Perfil | Contraseña inicial |
|---|---|---|
| `admin` | Acceso total | `cip2026` |
| `cajera1` | Caja | `cip2026` |
| `secretaria1` | Secretaría | `cip2026` |

Para detener el servidor presiona **Ctrl + C** en la terminal.

---

## 3. Configuración (.env)

`config.js` lee el archivo `.env` al arrancar. Cada variable acepta dos nombres (el prefijo `CIP_` tiene prioridad):

| Variable | Alternativa | Valor por defecto | Descripción |
|---|---|---|---|
| `CIP_DB_HOST` | `DB_HOST` | `localhost` | Servidor MySQL |
| `CIP_DB_PORT` | `DB_PORT` | `3306` | Puerto MySQL |
| `CIP_DB_USER` | `DB_USER` | `root` | Usuario MySQL |
| `CIP_DB_PASSWORD` | `DB_PASSWORD` | *(vacío)* | Contraseña MySQL |
| `CIP_DB_NAME` | `DB_NAME` | `cip_cdm` | Nombre de la base |
| `CIP_HOST` | — | `127.0.0.1` | Dirección donde escucha el servidor |
| `CIP_PORT` | `PORT` | `5000` | Puerto del servidor web |
| `CIP_SECRET_KEY` | — | clave de ejemplo | Clave para firmar los tokens |
| `CIP_PASSWORD_INICIAL` | — | `cip2026` | Contraseña que se asigna a los usuarios de ejemplo |

Ejemplo de `.env`:

```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=tu_contrasena_de_mysql
DB_NAME=cip_cdm
PORT=3000
```

> El puerto por defecto es **5000**; si tu `.env` define `PORT=3000`, el sistema corre en 3000.
> **No subas el `.env` a repositorios públicos**: contiene tu contraseña.

---

## 4. Arquitectura

Monolito modular dividido en tres capas. Cada capa solo habla con la inmediata inferior.

```text
┌──────────────────────────────────────────────────────────┐
│ CAPA 1 · Presentación (cliente/)                         │
│ Navegador: Secretaría · Caja · Trámite · Administración  │
└───────────────────────────┬──────────────────────────────┘
                            │ HTTPS · API REST (JSON + token)
┌───────────────────────────▼──────────────────────────────┐
│ CAPA 2 · Lógica de negocio (servidor/)  — Node + Express │
│ Seguridad · Colegiados y certificados · Caja y bancos    │
│ Trámite documentario · Biblioteca e inventario           │
│ Consultas y reportes (PDF y Excel)                       │
└───────────────────────────┬──────────────────────────────┘
                            │ SQL · transacciones (mysql2)
┌───────────────────────────▼──────────────────────────────┐
│ CAPA 3 · Datos (datos/)                                  │
│ MySQL «cip_cdm»: 30 tablas, claves foráneas, 21 vistas   │
│ Respaldo: mysqldump o exportación SQL                    │
└──────────────────────────────────────────────────────────┘
```

### Capa 1 · Presentación (`cliente/`)
Aplicación web en HTML + CSS + JavaScript, sin librerías externas. Menú por áreas:

- **Secretaría**: colegiados y certificados
- **Caja**: cobros y movimientos
- **Trámite**: expedientes
- **Administración**: reportes y seguridad

Se comunica con el servidor únicamente por la API REST, enviando un token en cada petición.

### Capa 2 · Lógica de negocio (`servidor/`)
Monolito modular en Node.js (Express). Cada módulo registra sus recursos y rutas en un objeto `API` común:

| Módulo | Responsabilidad |
|---|---|
| `nucleo.js` | Marco común: autenticación, permisos, CRUD genérico, exportación y manejo de errores |
| `seguridad.js` | Login, roles, permisos, auditoría, respaldos |
| `colegiados.js` | Colegiados, familiares, traslados, habilidad, certificados |
| `caja.js` | Movimientos, deudas, presupuesto, cuentas y extractos |
| `tramite.js` | Expedientes, seguimiento, derivación |
| `biblioteca_inventario.js` | Libros, préstamos, bienes patrimoniales |
| `reportes.js` | Vistas del esquema, reportes PDF y Excel |
| `documentos.js` | Generación de PDF (PDFKit) con códigos QR |

### Capa 3 · Datos (`datos/`)
- `conexion.js`: acceso a MySQL `cip_cdm` mediante `mysql2`, consultas parametrizadas y transacciones.
- `respaldo.js`: copia de seguridad con `mysqldump` o exportación SQL.

### Flujo de una petición
1. El navegador envía una petición a `/api/v1/...` con `Authorization: Bearer <token>`.
2. `nucleo.js` valida el token y el permiso del rol para esa operación.
3. El módulo de negocio correspondiente ejecuta la lógica.
4. `datos/conexion.js` consulta o modifica MySQL.
5. La respuesta vuelve como JSON (o como PDF/Excel en reportes).

---

## 5. Organización de archivos

```text
cip_sistema_ncapas/
├── app.js                 # Punto de arranque: crea Express, carga módulos, sirve cliente y API
├── config.js              # Configuración; lee .env y variables de entorno
├── .env                   # Credenciales locales de MySQL y puerto (no compartir)
├── .env.example           # Plantilla del .env
├── package.json           # Dependencias y scripts (start, respaldo)
├── package-lock.json      # Versiones exactas de dependencias
├── run.bat                # Arranque en Windows (doble clic)
├── run.sh                 # Arranque en Linux/Mac
├── README.md              # Este archivo
│
├── cliente/               # CAPA 1 · Presentación (servida en /cliente)
│   ├── index.html         #   Página principal (favicon, carga de scripts)
│   ├── css/app.css        #   Estilos (incluye la clase .logo)
│   ├── js/                #   Lógica del navegador: app.js (shell y menú),
│   │                      #   vistas.js (login, verificación pública, pantallas),
│   │                      #   ui.js (helpers como logoCip())
│   └── img/logo-cip.jpg   #   Logo oficial del CIP
│
├── servidor/              # CAPA 2 · Lógica de negocio
│   ├── nucleo.js
│   ├── seguridad.js
│   ├── colegiados.js
│   ├── caja.js
│   ├── tramite.js
│   ├── biblioteca_inventario.js
│   ├── reportes.js
│   └── documentos.js
│
├── datos/                 # CAPA 3 · Acceso a datos
│   ├── conexion.js
│   └── respaldo.js
│
├── docs/
│   └── Arquitectura_CIP_Capas.png   # Diagrama de arquitectura
│
├── uploads/               # Se crea solo: fotos/ y expedientes/ (archivos subidos)
├── backups/               # Se crea solo: respaldos generados
└── node_modules/          # Dependencias instaladas por npm install
```

> Los archivos dentro de `cliente/` (nombres de subcarpetas) están descritos según el historial del proyecto; si tu estructura difiere ligeramente, ajusta esta sección.

### Dependencias principales

| Paquete | Uso |
|---|---|
| `express` | Servidor web y API REST |
| `mysql2` | Conexión a MySQL |
| `multer` | Subida de archivos (fotos y expedientes) |
| `pdfkit` | Generación de PDF |
| `qrcode` | Códigos QR para verificación de certificados |
| `exceljs` | Exportación a Excel |

---

## 6. API REST

Todas las rutas cuelgan de `/api/v1` y requieren `Authorization: Bearer <token>`, excepto login y verificación pública.

- **Autenticación**: `POST /auth/login` · `GET /auth/yo` · `POST /p/clave`
- **Recursos genéricos**:
  - `GET /r/<recurso>/meta`
  - `GET /r/<recurso>?filtros&fmt=pdf|xlsx`
  - `GET | PUT | DELETE /r/<recurso>/<id>`
  - `POST /r/<recurso>`
  - `POST /r/<recurso>/<id>/accion/<acción>`
  - Recursos: `colegiado`, `certificado`, `expediente`, `movimiento`, `extracto`, `presupuesto`, `libro`, `prestamo`, `bien`, `usuario`, `rol`, `auditoria`, `universidad`, y los reportes `rep_*` / `est_*`
- **Específicos**:
  - `/colegiados/<id>/ficha`, `/habilidad`, `/familiares`, `/traslados`, `/deudas`
  - `/colegiados/<id>/doc/<fur-c|carnet|constancia-tramite|no-adeudo>`
  - `/certificados/<id>/pdf`
  - `/publico/certificados/<tipo>/<n>` (verificación pública, sin login)
  - `/tramite/<id>/seguimiento` · `/tramite/<id>/derivar`
  - `/seguridad/roles/<id>/permisos` · `/seguridad/respaldos`
  - `/dashboard`
  - `/salud` (comprobación de que el servidor responde)

---

## 7. Roles y permisos

El rol **ADMINISTRADOR** tiene acceso total. Los otros roles de ejemplo no tienen permisos sobre Certificados, Biblioteca ni Inventario. Para asignarlos: entra como `admin` → *Administración → Roles y permisos*.

---

## 8. Seguridad

- Token firmado con vencimiento de 12 horas.
- Permisos verificados en el servidor en cada operación.
- Consultas SQL parametrizadas.
- Contraseñas con PBKDF2 (`crypto`).
- Subida de archivos con lista blanca de extensiones (máx. 8 MB).
- Auditoría de operaciones.
- **En producción**: cambiar `CIP_SECRET_KEY`, cambiar las contraseñas iniciales y publicar detrás de **HTTPS** (nginx o IIS con certificado).

---

## 9. Respaldo

```bash
npm run respaldo
```

Ejecuta `datos/respaldo.js`, que usa `mysqldump` o, si no está disponible, una exportación SQL. Los archivos se guardan en `backups/`. También hay una opción de respaldos en *Administración*.

---

## 10. Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Access denied for user 'root'@'localhost' (using password: NO)` | Contraseña vacía en `.env` | Completa `DB_PASSWORD` con tu contraseña real |
| `Unknown database 'cip_cdm'` | La base no existe en tu MySQL | Crea/carga la base `cip_cdm` antes de iniciar |
| `ECONNREFUSED 127.0.0.1:3306` | MySQL apagado | Inicia el servicio de MySQL |
| `EADDRINUSE` | El puerto ya está en uso | Cambia `PORT` en `.env` o cierra el otro proceso |
| `Cannot find module ...` | Faltan dependencias | Ejecuta `npm install` |
| El logo o los cambios visuales no aparecen | Caché del navegador | Recarga con **Ctrl + F5** |
| No puedo entrar con `admin` | Contraseña distinta a la inicial | Usa `cip2026` o revisa `CIP_PASSWORD_INICIAL` |

---

**Sistema Integral del CIP · Consejo Departamental de Moquegua**
