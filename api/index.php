<?php
// ============================================================
//  Vibes · API REST mínima (PHP 8 + PDO + MySQL/MariaDB)
//  Una sola entrada:  api/index.php?r=<recurso>
//
//  GET  ?r=salud              → estado de la API y la base de datos
//  GET  ?r=rutas              → rutas de la comunidad
//  POST ?r=rutas              → guardar una ruta nueva
//  POST ?r=confirmar          → "yo también la tomé" (+1 confirmación)
//  GET  ?r=reportes           → reportes activos (últimas 6 h)
//  POST ?r=reportes           → crear reporte
//  POST ?r=votar              → "sigue ahí" / "ya no está"
//  POST ?r=registro           → crear cuenta (nombre + PIN)
//  POST ?r=login              → iniciar sesión, devuelve token
//  GET  ?r=perfil  (Bearer)   → favoritos y filtros del usuario
//  POST ?r=perfil  (Bearer)   → guardar favoritos y filtros
//  POST ?r=salir   (Bearer)   → cerrar sesión (invalida el token)
//  POST ?r=evento             → contar un uso (visita, planificar…), sin cookies
//  POST ?r=denunciar          → denunciar una ruta o reporte (3 personas = se oculta)
//  GET  ?r=moderacion (admin) → rutas y reportes por revisar
//  POST ?r=moderar    (admin) → aprobar, ocultar o borrar
//
//  Seguridad: consultas preparadas (sin inyección SQL), PIN con bcrypt,
//  validación de tipos y tamaños, errores sin detalles internos,
//  límite de peticiones por huella anónima de IP, bloqueo de la cuenta
//  tras 5 PIN fallidos, tokens guardados como SHA-256 que vencen a los
//  30 días, y una sola confirmación o voto por persona.
//  Requiere las migraciones database/migracion-001 y 002.
// ============================================================
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

const VIDA_REPORTE_H = 6;
const VOTOS_PARA_QUITAR = 3;
const TIPOS_RUTA = ['combi', 'mototaxi', 'lancha'];
const TIPOS_REPORTE = ['accidente', 'bloqueo', 'obra', 'clima', 'trafico', 'otro'];
const EVENTOS_CLIENTE = ['visita', 'planificar'];   // reporte, grabar_ruta y registro los cuenta el servidor al guardar
const DENUNCIAS_PARA_OCULTAR = 3;
const MOTIVOS = ['falsa', 'duplicada', 'ofensiva', 'spam', 'otro'];
const ACCIONES = ['aprobar', 'ocultar', 'borrar'];
const DIAS_SESION = 30;
const PIN_FALLIDOS = 5;
const MINUTOS_BLOQUEO = 15;

function responder(int $codigo, array $datos): never {
    http_response_code($codigo);
    echo json_encode($datos, JSON_UNESCAPED_UNICODE);
    exit;
}

function fallar(int $codigo, string $mensaje): never {
    responder($codigo, ['ok' => false, 'error' => $mensaje]);
}

function cuerpo(): array {
    $texto = file_get_contents('php://input') ?: '';
    if (strlen($texto) > 512 * 1024) fallar(413, 'Datos demasiado grandes');
    $json = json_decode($texto, true);
    return is_array($json) ? $json : [];
}

// Cualquier error inesperado responde JSON sin detalles internos.
set_exception_handler(function (Throwable $e): void {
    error_log('Vibes API: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Error interno del servidor'], JSON_UNESCAPED_UNICODE);
});

function config(): array {
    static $c = null;
    if ($c !== null) return $c;
    $archivo = __DIR__ . '/config.php';
    if (!is_file($archivo)) fallar(503, 'API sin configurar (falta api/config.php)');
    return $c = require $archivo;
}

/** Huella anónima de quien llama: HMAC de la IP con una sal secreta. La IP nunca se guarda. */
function huella(string $extra = ''): string {
    $c = config();
    $sal = $c['sal'] ?? hash('sha256', 'vibes|' . $c['clave'] . '|' . $c['base']);
    return hash_hmac('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|' . $extra, $sal);
}

/** Corta con 429 si esta huella pasó de $max peticiones de $accion en la ventana de $segundos. */
function limitar(string $accion, int $max, int $segundos): void {
    $clave = $accion . ':' . substr(huella(), 0, 40);
    $ventana = intdiv(time(), $segundos);
    db()->prepare('INSERT INTO limites (clave, ventana, cuenta) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE cuenta = cuenta + 1')
        ->execute([$clave, $ventana]);
    $q = db()->prepare('SELECT cuenta FROM limites WHERE clave = ? AND ventana = ?');
    $q->execute([$clave, $ventana]);
    if (random_int(1, 200) === 1) db()->exec('DELETE FROM limites WHERE actualizado < NOW() - INTERVAL 1 DAY');
    if ((int) $q->fetchColumn() > $max) {
        header('Retry-After: ' . ($segundos - time() % $segundos));
        fallar(429, 'Demasiadas solicitudes. Intenta de nuevo en unos minutos.');
    }
}

/** Quién confirma o vota: la cuenta si hay sesión, si no la huella anónima. */
function votante(): string {
    $u = usuarioActual();
    return $u ? 'u:' . $u['id'] : 'ip:' . substr(huella(), 0, 60);
}

function contarEvento(string $evento): void {
    db()->prepare('INSERT INTO estadisticas (dia, evento, cuenta) VALUES (CURDATE(), ?, 1) ON DUPLICATE KEY UPDATE cuenta = cuenta + 1')
        ->execute([$evento]);
}

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = config();
    try {
        $pdo = new PDO(
            "mysql:host={$c['host']};port={$c['puerto']};dbname={$c['base']};charset=utf8mb4",
            $c['usuario'], $c['clave'],
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC],
        );
    } catch (PDOException) {
        fallar(503, 'No se pudo conectar a la base de datos');
    }
    return $pdo;
}

/** Valida una lista de puntos [[lat, lng], ...] dentro de la región Puno. */
function puntos(mixed $lista, int $min, int $max): array {
    if (!is_array($lista) || count($lista) < $min || count($lista) > $max) fallar(400, 'Lista de puntos inválida');
    $salida = [];
    foreach ($lista as $p) {
        if (!is_array($p) || count($p) !== 2 || !is_numeric($p[0]) || !is_numeric($p[1])) fallar(400, 'Punto inválido');
        [$lat, $lng] = [(float) $p[0], (float) $p[1]];
        if ($lat < -18 || $lat > -12 || $lng < -72 || $lng > -68) fallar(400, 'Punto fuera de la región Puno');
        $salida[] = [round($lat, 6), round($lng, 6)];
    }
    return $salida;
}

function texto(mixed $v, int $max): string {
    $t = mb_substr(trim(strip_tags((string) ($v ?? ''))), 0, $max);
    // Anti-spam: sin enlaces ni números de teléfono en nombres y reportes.
    if (preg_match('~https?://|www\.|\.(com|net|org|pe|xyz)\b|\d{3}[\s.-]?\d{3}[\s.-]?\d{3}~i', $t)) fallar(400, 'No se permiten enlaces ni números de teléfono');
    return $t;
}

function idValido(mixed $v): string {
    $id = (string) ($v ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id)) fallar(400, 'Id inválido');
    return $id;
}

/** Usuario dueño del token Bearer, o null. */
function usuarioActual(): ?array {
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer ([a-f0-9]{64})$/', $h, $m)) return null;
    static $cache = [];
    if (!array_key_exists($m[1], $cache)) {
        $q = db()->prepare('SELECT id, nombre, datos, es_admin FROM usuarios WHERE token = ? AND token_expira > NOW()');
        $q->execute([hash('sha256', $m[1])]);
        $cache[$m[1]] = $q->fetch() ?: null;
    }
    return $cache[$m[1]];
}

function moderador(): array {
    $u = usuarioActual() ?? fallar(401, 'Sesión no válida');
    if (!(int) $u['es_admin']) fallar(403, 'Solo para moderadores');
    return $u;
}

function tablaDe(string $tipo): string {
    return match ($tipo) { 'ruta' => 'rutas', 'reporte' => 'reportes', default => fallar(400, 'Tipo inválido') };
}

function registrarModeracion(?int $usuarioId, string $tipo, string $id, string $accion): void {
    db()->prepare('INSERT INTO moderacion_log (usuario_id, tipo, objeto_id, accion) VALUES (?, ?, ?, ?)')
        ->execute([$usuarioId, $tipo, $id, $accion]);
}

/** Crea una sesión nueva: al cliente va el token; en la base, solo su SHA-256. */
function abrirSesion(int $usuarioId): string {
    $token = bin2hex(random_bytes(32));
    db()->prepare('UPDATE usuarios SET token = ?, token_expira = NOW() + INTERVAL ' . DIAS_SESION . ' DAY, intentos = 0, bloqueado_hasta = NULL WHERE id = ?')
        ->execute([hash('sha256', $token), $usuarioId]);
    return $token;
}

function rutaDeFila(array $f): array {
    return [
        'id' => $f['id'], 'nombre' => $f['nombre'], 'tipo' => $f['tipo'],
        'tarifa' => (float) $f['tarifa'], 'velocidad' => (int) $f['velocidad'],
        'trazo' => json_decode($f['trazo'], true), 'paradas' => json_decode($f['paradas'], true),
        'confirmaciones' => (int) $f['confirmaciones'], 'creado' => (int) $f['ts'] * 1000,
        'aprobada' => ($f['estado'] ?? '') === 'aprobada',
    ];
}

$recurso = $_GET['r'] ?? '';
$metodo = $_SERVER['REQUEST_METHOD'];

switch ("$metodo $recurso") {
    case 'GET salud':
        db()->query('SELECT 1');
        responder(200, ['ok' => true, 'db' => true]);

    // ---------------- Rutas de la comunidad ----------------
    case 'GET rutas':
        $filas = db()->query("SELECT *, UNIX_TIMESTAMP(creado) AS ts FROM rutas WHERE estado <> 'oculta' ORDER BY creado DESC LIMIT 500")->fetchAll();
        // Ids ocultados por moderación: los celulares que los tenían guardados los borran.
        $ocultas = db()->query("SELECT id FROM rutas WHERE estado = 'oculta'
            UNION SELECT objeto_id FROM moderacion_log WHERE tipo = 'ruta' AND accion = 'borrar'")->fetchAll(PDO::FETCH_COLUMN);
        responder(200, ['ok' => true, 'rutas' => array_map('rutaDeFila', $filas), 'ocultas' => $ocultas]);

    case 'POST rutas':
        limitar('ruta', 10, 3600);
        $b = cuerpo();
        $tipo = in_array($b['tipo'] ?? '', TIPOS_RUTA, true) ? $b['tipo'] : fallar(400, 'Tipo inválido');
        $nombre = texto($b['nombre'] ?? '', 60);
        if ($nombre === '') fallar(400, 'Falta el nombre');
        $usuario = usuarioActual();
        $id = idValido($b['id'] ?? '');
        $q = db()->prepare('INSERT IGNORE INTO rutas (id, nombre, tipo, tarifa, velocidad, trazo, paradas, usuario_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        $q->execute([
            $id, $nombre, $tipo,
            max(0, min(500, (float) ($b['tarifa'] ?? 0))),
            max(1, min(80, (int) ($b['velocidad'] ?? 15))),
            json_encode(puntos($b['trazo'] ?? null, 2, 5000)),
            json_encode(puntos($b['paradas'] ?? [], 0, 200)),
            $usuario['id'] ?? null,
        ]);
        if ($q->rowCount() === 1) {
            // Quien la graba cuenta como la primera confirmación.
            db()->prepare('INSERT IGNORE INTO confirmaciones (ruta_id, votante) VALUES (?, ?)')->execute([$id, votante()]);
            contarEvento('grabar_ruta');
        }
        responder(201, ['ok' => true]);

    case 'POST confirmar':
        limitar('confirmar', 60, 3600);
        $id = idValido(cuerpo()['id'] ?? '');
        $existe = db()->prepare('SELECT 1 FROM rutas WHERE id = ?');
        $existe->execute([$id]);
        if (!$existe->fetchColumn()) fallar(404, 'Ruta no encontrada');
        $q = db()->prepare('INSERT IGNORE INTO confirmaciones (ruta_id, votante) VALUES (?, ?)');
        $q->execute([$id, votante()]);
        $nueva = $q->rowCount() === 1;   // 0 = esta persona ya la había confirmado
        if ($nueva) db()->prepare('UPDATE rutas SET confirmaciones = confirmaciones + 1 WHERE id = ?')->execute([$id]);
        responder(200, ['ok' => true, 'contada' => $nueva]);

    // ---------------- Reportes en vivo ----------------
    case 'GET reportes':
        $q = db()->prepare("SELECT *, UNIX_TIMESTAMP(creado) AS ts FROM reportes WHERE creado > NOW() - INTERVAL ? HOUR AND ya_no < ? AND estado <> 'oculta' ORDER BY creado DESC");
        $q->execute([VIDA_REPORTE_H, VOTOS_PARA_QUITAR]);
        $o = db()->prepare("SELECT id FROM reportes WHERE creado > NOW() - INTERVAL ? HOUR AND estado = 'oculta'
            UNION SELECT objeto_id FROM moderacion_log WHERE tipo = 'reporte' AND accion = 'borrar' AND creado > NOW() - INTERVAL ? HOUR");
        $o->execute([VIDA_REPORTE_H, VIDA_REPORTE_H]);
        $lista = array_map(fn ($f) => [
            'id' => $f['id'], 'tipo' => $f['tipo'], 'pos' => [(float) $f['lat'], (float) $f['lng']],
            'texto' => $f['texto'], 'sigue' => (int) $f['sigue'], 'yaNo' => (int) $f['ya_no'],
            'creado' => (int) $f['ts'] * 1000,
        ], $q->fetchAll());
        responder(200, ['ok' => true, 'reportes' => $lista, 'ocultos' => $o->fetchAll(PDO::FETCH_COLUMN)]);

    case 'POST reportes':
        limitar('reporte', 10, 3600);
        $b = cuerpo();
        $tipo = in_array($b['tipo'] ?? '', TIPOS_REPORTE, true) ? $b['tipo'] : 'otro';
        [$pos] = puntos([$b['pos'] ?? null], 1, 1);
        $q = db()->prepare('INSERT IGNORE INTO reportes (id, tipo, lat, lng, texto) VALUES (?, ?, ?, ?, ?)');
        $q->execute([idValido($b['id'] ?? ''), $tipo, $pos[0], $pos[1], texto($b['texto'] ?? '', 140)]);
        if ($q->rowCount() === 1) contarEvento('reporte');
        responder(201, ['ok' => true]);

    case 'POST votar':
        limitar('votar', 60, 3600);
        $b = cuerpo();
        $campo = match ($b['voto'] ?? '') { 'sigue' => 'sigue', 'yaNo' => 'ya_no', default => fallar(400, 'Voto inválido') };
        $id = idValido($b['id'] ?? '');
        $existe = db()->prepare('SELECT 1 FROM reportes WHERE id = ?');
        $existe->execute([$id]);
        if (!$existe->fetchColumn()) fallar(404, 'Reporte no encontrado');
        $q = db()->prepare('INSERT IGNORE INTO votos (reporte_id, votante, voto) VALUES (?, ?, ?)');
        $q->execute([$id, votante(), $campo]);
        $nuevo = $q->rowCount() === 1;   // un voto por persona y por reporte
        if ($nuevo) db()->prepare("UPDATE reportes SET $campo = $campo + 1 WHERE id = ?")->execute([$id]);   // $campo viene de una lista cerrada
        responder(200, ['ok' => true, 'contado' => $nuevo]);

    // ---------------- Cuentas ----------------
    case 'POST registro':
    case 'POST login':
        limitar('cuenta', 20, 900);   // 20 intentos cada 15 min por huella de IP
        $b = cuerpo();
        $nombre = texto($b['nombre'] ?? '', 30);
        $clave = mb_strtolower($nombre);
        $pin = (string) ($b['pin'] ?? '');
        if (mb_strlen($nombre) < 3) fallar(400, 'El nombre debe tener al menos 3 letras');
        if (!preg_match('/^\d{4,6}$/', $pin)) fallar(400, 'El PIN debe tener de 4 a 6 números');
        if ($recurso === 'registro') {
            limitar('registro', 5, 3600);
            $datos = json_encode(is_array($b['datos'] ?? null) ? $b['datos'] : new stdClass());
            try {
                db()->prepare('INSERT INTO usuarios (nombre, clave, pin_hash, datos) VALUES (?, ?, ?, ?)')
                    ->execute([$nombre, $clave, password_hash($pin, PASSWORD_BCRYPT), $datos]);
            } catch (PDOException) {
                fallar(409, 'Ese usuario ya existe');
            }
            $token = abrirSesion((int) db()->lastInsertId());
            contarEvento('registro');
            responder(201, ['ok' => true, 'token' => $token, 'nombre' => $nombre, 'datos' => json_decode($datos, true)]);
        }
        $q = db()->prepare('SELECT id, nombre, pin_hash, datos, intentos, bloqueado_hasta > NOW() AS bloqueado FROM usuarios WHERE clave = ?');
        $q->execute([$clave]);
        $u = $q->fetch();
        if ($u && $u['bloqueado']) fallar(429, 'Cuenta bloqueada ' . MINUTOS_BLOQUEO . ' minutos por varios PIN incorrectos');
        if (!$u || !password_verify($pin, $u['pin_hash'])) {
            if ($u) {
                $fallos = (int) $u['intentos'] + 1;
                if ($fallos >= PIN_FALLIDOS) {
                    db()->prepare('UPDATE usuarios SET intentos = 0, bloqueado_hasta = NOW() + INTERVAL ' . MINUTOS_BLOQUEO . ' MINUTE WHERE id = ?')->execute([$u['id']]);
                } else {
                    db()->prepare('UPDATE usuarios SET intentos = ? WHERE id = ?')->execute([$fallos, $u['id']]);
                }
            }
            fallar(401, 'Usuario o PIN incorrecto');
        }
        $token = abrirSesion((int) $u['id']);
        responder(200, ['ok' => true, 'token' => $token, 'nombre' => $u['nombre'], 'datos' => json_decode($u['datos'], true)]);

    case 'GET perfil':
        $u = usuarioActual() ?? fallar(401, 'Sesión no válida');
        responder(200, ['ok' => true, 'nombre' => $u['nombre'], 'datos' => json_decode($u['datos'], true)]);

    case 'POST perfil':
        $u = usuarioActual() ?? fallar(401, 'Sesión no válida');
        $datos = cuerpo()['datos'] ?? null;
        if (!is_array($datos)) fallar(400, 'Datos inválidos');
        $json = json_encode([
            'lugares' => array_slice($datos['lugares'] ?? [], 0, 100),
            'rutas' => array_slice($datos['rutas'] ?? [], 0, 100),
            'filtros' => $datos['filtros'] ?? new stdClass(),
        ], JSON_UNESCAPED_UNICODE);
        if (strlen($json) > 64 * 1024) fallar(413, 'Demasiados favoritos');
        db()->prepare('UPDATE usuarios SET datos = ? WHERE id = ?')->execute([$json, $u['id']]);
        responder(200, ['ok' => true]);

    case 'POST salir':
        $u = usuarioActual();
        if ($u) db()->prepare('UPDATE usuarios SET token = NULL, token_expira = NULL WHERE id = ?')->execute([$u['id']]);
        responder(200, ['ok' => true]);

    // ---------------- Moderación ----------------
    case 'POST denunciar':
        limitar('denunciar', 20, 3600);
        $b = cuerpo();
        $tipo = (string) ($b['tipo'] ?? '');
        $tabla = tablaDe($tipo);
        $id = idValido($b['id'] ?? '');
        $motivo = in_array($b['motivo'] ?? '', MOTIVOS, true) ? $b['motivo'] : 'otro';
        $existe = db()->prepare("SELECT estado FROM $tabla WHERE id = ?");   // $tabla viene de una lista cerrada
        $existe->execute([$id]);
        $estado = $existe->fetchColumn();
        if ($estado === false) fallar(404, 'No encontrado');
        $q = db()->prepare('INSERT IGNORE INTO denuncias (tipo, objeto_id, votante, motivo) VALUES (?, ?, ?, ?)');
        $q->execute([$tipo, $id, votante(), $motivo]);
        $nueva = $q->rowCount() === 1;   // una denuncia por persona
        $oculta = false;
        if ($nueva) {
            db()->prepare("UPDATE $tabla SET denuncias = denuncias + 1 WHERE id = ?")->execute([$id]);
            // Con 3 denuncias de personas distintas se oculta hasta que un moderador la revise.
            // Lo ya aprobado por un moderador no se oculta solo.
            $u = db()->prepare("UPDATE $tabla SET estado = 'oculta' WHERE id = ? AND estado = 'visible' AND denuncias >= ?");
            $u->execute([$id, DENUNCIAS_PARA_OCULTAR]);
            if ($oculta = $u->rowCount() === 1) registrarModeracion(null, $tipo, $id, 'auto_ocultar');
        }
        responder(200, ['ok' => true, 'contada' => $nueva, 'oculta' => $oculta]);

    case 'GET moderacion':
        moderador();
        $rutas = db()->query("SELECT r.*, UNIX_TIMESTAMP(r.creado) AS ts, u.nombre AS autor,
                (SELECT GROUP_CONCAT(DISTINCT d.motivo) FROM denuncias d WHERE d.tipo = 'ruta' AND d.objeto_id = r.id) AS motivos
            FROM rutas r LEFT JOIN usuarios u ON u.id = r.usuario_id
            WHERE r.estado <> 'aprobada'
            ORDER BY r.estado = 'oculta' DESC, r.denuncias DESC, r.creado DESC LIMIT 200")->fetchAll();
        $reportes = db()->query("SELECT r.*, UNIX_TIMESTAMP(r.creado) AS ts,
                (SELECT GROUP_CONCAT(DISTINCT d.motivo) FROM denuncias d WHERE d.tipo = 'reporte' AND d.objeto_id = r.id) AS motivos
            FROM reportes r
            WHERE r.creado > NOW() - INTERVAL 2 DAY AND r.estado <> 'aprobada'
            ORDER BY r.estado = 'oculta' DESC, r.denuncias DESC, r.creado DESC LIMIT 200")->fetchAll();
        responder(200, ['ok' => true,
            'rutas' => array_map(fn ($f) => rutaDeFila($f) + ['estado' => $f['estado'], 'denuncias' => (int) $f['denuncias'], 'motivos' => $f['motivos'], 'autor' => $f['autor']], $rutas),
            'reportes' => array_map(fn ($f) => [
                'id' => $f['id'], 'tipo' => $f['tipo'], 'pos' => [(float) $f['lat'], (float) $f['lng']], 'texto' => $f['texto'],
                'sigue' => (int) $f['sigue'], 'yaNo' => (int) $f['ya_no'], 'creado' => (int) $f['ts'] * 1000,
                'estado' => $f['estado'], 'denuncias' => (int) $f['denuncias'], 'motivos' => $f['motivos'],
            ], $reportes),
        ]);

    case 'POST moderar':
        $u = moderador();
        $b = cuerpo();
        $tipo = (string) ($b['tipo'] ?? '');
        $tabla = tablaDe($tipo);
        $id = idValido($b['id'] ?? '');
        $accion = in_array($b['accion'] ?? '', ACCIONES, true) ? $b['accion'] : fallar(400, 'Acción inválida');
        $q = match ($accion) {
            'aprobar' => db()->prepare("UPDATE $tabla SET estado = 'aprobada' WHERE id = ?"),
            'ocultar' => db()->prepare("UPDATE $tabla SET estado = 'oculta' WHERE id = ?"),
            'borrar'  => db()->prepare("DELETE FROM $tabla WHERE id = ?"),
        };
        $q->execute([$id]);
        if ($q->rowCount() === 0 && $accion === 'borrar') fallar(404, 'No encontrado');
        if ($accion === 'borrar') db()->prepare('DELETE FROM denuncias WHERE tipo = ? AND objeto_id = ?')->execute([$tipo, $id]);
        registrarModeracion((int) $u['id'], $tipo, $id, $accion);
        responder(200, ['ok' => true]);

    // ---------------- Analítica sin cookies ----------------
    // Solo suma conteos por día. Para visitantes únicos se usa una huella que
    // cambia cada día (IP + navegador + fecha, con sal secreta) y se borra a los 2 días.
    case 'POST evento':
        limitar('evento', 300, 3600);
        $evento = cuerpo()['evento'] ?? '';
        if (!in_array($evento, EVENTOS_CLIENTE, true)) fallar(400, 'Evento inválido');
        contarEvento($evento);
        if ($evento === 'visita') {
            $dia = date('Y-m-d');
            $h = substr(huella(($_SERVER['HTTP_USER_AGENT'] ?? '') . '|' . $dia), 0, 32);
            $q = db()->prepare('INSERT IGNORE INTO visitantes (dia, huella) VALUES (CURDATE(), ?)');
            $q->execute([$h]);
            if ($q->rowCount() === 1) contarEvento('visitante');
            if (random_int(1, 100) === 1) db()->exec('DELETE FROM visitantes WHERE dia < CURDATE() - INTERVAL 2 DAY');
        }
        responder(200, ['ok' => true]);

    default:
        fallar(404, 'Recurso no encontrado');
}
