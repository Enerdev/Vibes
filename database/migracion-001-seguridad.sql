-- ============================================================
--  Vibes · Migración 001: seguridad y analítica (Fase 0)
--
--  Para una base que YA EXISTE (por ejemplo lapreperu_vibe en Plesk).
--  Cómo aplicarla:
--    1. Plesk → Bases de datos → phpMyAdmin → elige tu base (lapreperu_vibe).
--    2. Pestaña "SQL" → pega TODO este archivo → Continuar.
--  Ejecútala UNA sola vez. Si la repites, phpMyAdmin dirá
--  "Duplicate column name": significa que ya estaba aplicada.
--
--  Qué agrega:
--    · usuarios: vencimiento de sesión y bloqueo tras PIN fallidos.
--    · confirmaciones / votos: una confirmación o voto por persona.
--    · limites: límite de peticiones por minuto u hora.
--    · estadisticas / visitantes: uso de la app sin cookies ni IP guardadas.
-- ============================================================

-- 1. Cuentas: el token ahora se guarda como hash SHA-256 y vence a los 30 días.
ALTER TABLE usuarios
  ADD COLUMN token_expira    DATETIME NULL AFTER token,
  ADD COLUMN intentos        TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER token_expira,
  ADD COLUMN bloqueado_hasta DATETIME NULL AFTER intentos;

-- Las sesiones abiertas antes de la migración se cierran (el usuario vuelve a entrar con su PIN).
UPDATE usuarios SET token = NULL;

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
