-- ============================================================
--  Vibes · Migración 002: moderación de rutas y reportes
--
--  Requiere la migración 001. Cómo aplicarla:
--    phpMyAdmin → base lapreperu_vibe → pestaña "SQL" → pega TODO → Continuar.
--  Ejecútala UNA sola vez ("Duplicate column name" = ya estaba aplicada).
--
--  Qué agrega:
--    · Denuncias: cualquier persona puede denunciar una ruta o un reporte
--      (una vez). Con 3 denuncias de personas distintas se oculta sola.
--    · Estado de cada ruta y reporte: visible, oculta o aprobada
--      (aprobada = revisada por un moderador; las denuncias ya no la ocultan).
--    · Moderadores: cuentas con es_admin = 1 usan moderacion.html.
--    · Bitácora de cada acción de moderación.
-- ============================================================

ALTER TABLE usuarios
  ADD COLUMN es_admin TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE rutas
  ADD COLUMN estado    ENUM('visible','oculta','aprobada') NOT NULL DEFAULT 'visible',
  ADD COLUMN denuncias INT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX idx_rutas_estado (estado);

ALTER TABLE reportes
  ADD COLUMN estado    ENUM('visible','oculta','aprobada') NOT NULL DEFAULT 'visible',
  ADD COLUMN denuncias INT UNSIGNED NOT NULL DEFAULT 0;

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
