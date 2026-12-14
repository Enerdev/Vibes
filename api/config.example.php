<?php
// Copia este archivo como config.php y pon los datos de tu base de datos.
// En Plesk: Bases de datos → (tu base) → "Información de conexión".
// config.php NO se sube a GitHub (está en .gitignore).
return [
    'host'     => 'localhost',
    'puerto'   => 3306,
    'base'     => 'vibes',
    'usuario'  => 'vibes_user',
    'clave'    => 'CAMBIA_ESTA_CLAVE',
    // Opcional: texto largo y secreto para anonimizar IPs (huellas). Si falta,
    // se deriva de la clave de la base. Genera uno con:  php -r "echo bin2hex(random_bytes(32));"
    // 'sal'   => 'PEGA_AQUI_64_CARACTERES',
];
