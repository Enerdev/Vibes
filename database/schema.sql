-- ============================================================
--  Vibes · Base de datos MySQL / MariaDB
--  Instalación NUEVA. En local:
--    mysql -u root < database/schema.sql
--  En Plesk la base ya existe con otro nombre: borra las dos líneas
--  CREATE DATABASE / USE y ejecuta el resto en phpMyAdmin.
--  Si tu base ya tiene las tablas, usa migracion-001-seguridad.sql
--  y luego migracion-002-moderacion.sql.
-- ============================================================
CREATE DATABASE IF NOT EXISTS vibes CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE vibes;

-- Usuarios: el PIN se guarda con password_hash (bcrypt), nunca en texto plano.
CREATE TABLE IF NOT EXISTS usuarios (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre      VARCHAR(30)  NOT NULL,
  clave       VARCHAR(30)  NOT NULL UNIQUE,          -- nombre en minúsculas, para iniciar sesión
  pin_hash    VARCHAR(255) NOT NULL,
  token       CHAR(64)     NULL UNIQUE,              -- SHA-256 del token de sesión (Bearer)
  token_expira    DATETIME NULL,                     -- la sesión vence a los 30 días
  intentos        TINYINT UNSIGNED NOT NULL DEFAULT 0, -- PIN fallidos seguidos
  bloqueado_hasta DATETIME NULL,                     -- 5 fallos = 15 minutos bloqueada
  es_admin        TINYINT(1) NOT NULL DEFAULT 0,     -- 1 = moderador (moderacion.html)
  datos       JSON         NOT NULL,                 -- lugares, rutas favoritas y filtros
  creado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Rutas grabadas por la comunidad (combi, mototaxi, lancha).
CREATE TABLE IF NOT EXISTS rutas (
  id              VARCHAR(40)  PRIMARY KEY,           -- id generado en el celular
  nombre          VARCHAR(60)  NOT NULL,
  tipo            ENUM('combi','mototaxi','lancha') NOT NULL,
  tarifa          DECIMAL(6,2) NOT NULL DEFAULT 0,
  velocidad       SMALLINT     NOT NULL DEFAULT 15,   -- km/h
  trazo           JSON         NOT NULL,              -- [[lat, lng], ...]
  paradas         JSON         NOT NULL,              -- [[lat, lng], ...]
  confirmaciones  INT UNSIGNED NOT NULL DEFAULT 1,
  usuario_id      INT UNSIGNED NULL,
  estado          ENUM('visible','oculta','aprobada') NOT NULL DEFAULT 'visible',
  denuncias       INT UNSIGNED NOT NULL DEFAULT 0,
  creado          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_rutas_estado (estado),
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Reportes en vivo (accidente, bloqueo, obra, clima...). Caducan a las 6 h.
CREATE TABLE IF NOT EXISTS reportes (
  id      VARCHAR(40)  PRIMARY KEY,
  tipo    VARCHAR(20)  NOT NULL,
  lat     DECIMAL(9,6) NOT NULL,
  lng     DECIMAL(9,6) NOT NULL,
  texto   VARCHAR(140) NOT NULL DEFAULT '',
  sigue   INT UNSIGNED NOT NULL DEFAULT 0,
  ya_no   INT UNSIGNED NOT NULL DEFAULT 0,
  estado    ENUM('visible','oculta','aprobada') NOT NULL DEFAULT 'visible',
  denuncias INT UNSIGNED NOT NULL DEFAULT 0,
  creado  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_reportes_creado (creado)
) ENGINE=InnoDB;

-- ---------- Seguridad y analítica (igual que migracion-001-seguridad.sql) ----------
-- 2. Una confirmación por persona y por ruta comunitaria.
CREATE TABLE IF NOT EXISTS confirmaciones (
  ruta_id  VARCHAR(40) NOT NULL,
  votante  VARCHAR(64) NOT NULL,                 -- 'u:<id de usuario>' o 'ip:<huella anónima>'
  creado   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ruta_id, votante),
  FOREIGN KEY (ruta_id) REFERENCES rutas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Un voto ("sigue ahí" / "ya no está") por persona y por reporte.
CREATE TABLE IF NOT EXISTS votos (
  reporte_id  VARCHAR(40) NOT NULL,
  votante     VARCHAR(64) NOT NULL,
  voto        ENUM('sigue','ya_no') NOT NULL,
  creado      DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reporte_id, votante),
  FOREIGN KEY (reporte_id) REFERENCES reportes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Límite de peticiones: cuántas hizo cada huella anónima en cada ventana de tiempo.
CREATE TABLE IF NOT EXISTS limites (
  clave        VARCHAR(64)  NOT NULL,            -- acción + huella anónima de la IP
  ventana      INT UNSIGNED NOT NULL,            -- número de minuto u hora
  cuenta       INT UNSIGNED NOT NULL DEFAULT 0,
  actualizado  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (clave, ventana),
  INDEX idx_limites_actualizado (actualizado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Analítica sin cookies: solo conteos por día. No se guarda ni IP ni identificador del celular.
CREATE TABLE IF NOT EXISTS estadisticas (
  dia     DATE         NOT NULL,
  evento  VARCHAR(20)  NOT NULL,                 -- visita, visitante, planificar, reporte, grabar_ruta, registro
  cuenta  INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (dia, evento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Visitantes únicos del día: huella que cambia cada día y se borra a los 2 días.
CREATE TABLE IF NOT EXISTS visitantes (
  dia     DATE     NOT NULL,
  huella  CHAR(32) NOT NULL,
  PRIMARY KEY (dia, huella)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Moderación (igual que migracion-002-moderacion.sql) ----------
-- Una denuncia por persona y por ruta o reporte.
CREATE TABLE IF NOT EXISTS denuncias (
  tipo       ENUM('ruta','reporte') NOT NULL,
  objeto_id  VARCHAR(40) NOT NULL,
  votante    VARCHAR(64) NOT NULL,             -- 'u:<id de usuario>' o 'ip:<huella anónima>'
  motivo     ENUM('falsa','duplicada','ofensiva','spam','otro') NOT NULL DEFAULT 'falsa',
  creado     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tipo, objeto_id, votante)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quién moderó qué y cuándo.
CREATE TABLE IF NOT EXISTS moderacion_log (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id  INT UNSIGNED NULL,
  tipo        ENUM('ruta','reporte') NOT NULL,
  objeto_id   VARCHAR(40)  NOT NULL,
  accion      ENUM('aprobar','ocultar','borrar','auto_ocultar') NOT NULL,
  creado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Para nombrar moderador a una cuenta, ejecuta (cambia el nombre en minúsculas):
--   UPDATE usuarios SET es_admin = 1 WHERE clave = 'tu_usuario';
