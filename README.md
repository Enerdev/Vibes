# Vibes · Muévete por Puno 🚌⛵

Mapa vivo del transporte de Puno: rutas de combis, paraderos, mototaxis, taxis,
lanchas del Lago Titicaca y reportes de la comunidad en tiempo real.

**🌐 Proyecto publicado:** https://vibes.lapreperu.com (HTTPS, con base de datos conectada).

> 🚌 **Rutas oficiales.** Las 47 rutas urbanas de combi salen del *Plan Regulador de Rutas
> de Transporte Público* de la Municipalidad Provincial de Puno (Ord. 326-2012), con su
> itinerario calle por calle; el trazo se reconstruyó con OpenStreetMap (ODbL) + OSRM
> (`data/rutas-oficiales.js`). El plan es de 2011-2012: validar en campo.
>
> ⚠️ Lugares, horarios, tarifas, mototaxis y lanchas de `data/puno.js` siguen siendo
> aproximados (demo).

## Qué hace el MVP

| Módulo | Descripción |
|---|---|
| 🗺️ **Mapa de rutas** | 47 rutas oficiales de combi (RTU-01 a RTU-50) con empresa, frecuencia y paraderos en las intersecciones del itinerario; trazos por calles reales. |
| 📡 **En vivo** | Combis moviéndose en el mapa y tiempo estimado de llegada a cada paradero (simulación; en producción vendría del GPS). |
| 🧭 **¿Cómo llego?** | Compara caminar, combi directa, combi con transbordo, taxi y mototaxi: tiempo, costo y pasos. Incluye medio pasaje estudiantil. |
| ⛵ **Lago** | Estado del lago con viento real (Open-Meteo) y próximas salidas a Uros, Taquile y Amantaní. |
| ⚠️ **Reportes** | Accidentes, bloqueos/paros, obras, granizo/helada. La comunidad confirma "sigue ahí" o "ya no está"; caducan a las 6 h. |
| 🚐 **Salir de Puno** | Salidas a Juliaca, aeropuerto, Ilave, Juli, Desaguadero, Lampa, Cusco y Arequipa. |
| ⭐ **Registrar ruta** | Función estrella: graba con el GPS del celular rutas y paraderos de combis, mototaxis y lanchas que no están en ningún mapa. La comunidad las valida (2+ confirmaciones). Exporta/importa GeoJSON. |
| 🕸️ **Grafo** | La red es un grafo; Dijkstra encuentra la ruta óptima y se adapta a los reportes activos. |
| 🗺️ **Datos OSM** | 52 paraderos, terminales y muelles reales de OpenStreetMap (API Overpass). |
| 🏔️ **Región** | 13 provincias de la región Puno y 15 distritos de la provincia de Puno. |
| 📴 **Offline** | Es PWA: se instala en el celular y abre sin señal con las rutas y el mapa ya visto. |

## Cómo correrlo

No necesita instalar nada. Solo hay que servirlo por HTTP (los módulos JS no funcionan con `file://`):

```bash
cd Vibes
python3 -m http.server 8080
# abrir http://localhost:8080
```

**En el servidor Plesk:** sube la carpeta completa al `httpdocs` del dominio. Debe ir con **HTTPS**
para que funcionen la ubicación y el modo offline.

## Estructura

```
index.html            Interfaz
css/app.css           Estilos (desktop = panel lateral, móvil = hoja inferior)
data/puno.js          ⭐ Datos: lugares, tarifas, lanchas, interprovincial
data/rutas-oficiales.js  47 rutas del Plan Regulador municipal (generado)
js/app.js             Mapa, capas y pantallas
js/red.js             Red de rutas + trazos por calles (OSRM)
js/planificador.js    Algoritmo de "¿Cómo llego?"
js/envivo.js          Simulación de unidades y tiempos de llegada
js/lago.js            Clima del lago y próximas salidas
js/reportes.js        Reportes de la comunidad
sw.js                 Service worker (offline)
```

## Agregar o corregir una ruta

Edita `data/puno.js`:

1. Si el paradero no existe, agrégalo en `LUGARES` con su `id` y coordenadas `[lat, lng]`
   (clic derecho en Google Maps → copiar coordenadas).
2. Agrega la línea en `RUTAS` con las paradas **en orden de recorrido**:

```js
{ id: 'L5', nombre: 'Línea 5 · Origen ⇄ Destino', color: '#00e0ff',
  frecuencia: 7, horario: '06:00 – 21:00', unidades: 3,
  paradas: ['plaza', 'pino', 'bellavista'] },
```

3. Si cambias el recorrido de una ruta existente, borra el caché del navegador
   (`localStorage` → `vibes:trazos:v1`) para que se vuelva a trazar.

## Base de datos (MySQL en Plesk)

Sin base de datos la app funciona en **modo local** (todo en el celular). Con ella, rutas, reportes y cuentas se comparten entre todos.

1. Plesk → **Bases de datos → Añadir base de datos** (nombre `vibes`, crea un usuario con contraseña).
2. Abre **phpMyAdmin** de esa base y ejecuta `database/schema.sql` sin las líneas `CREATE DATABASE` y `USE` (pestaña SQL o Importar).
   - **¿La base ya tenía las tablas?** Ejecuta solo `database/migracion-001-seguridad.sql`, una vez.
     Agrega vencimiento de sesión, bloqueo tras 5 PIN fallidos, una confirmación o voto por persona,
     límite de peticiones y analítica sin cookies.
   - Después ejecuta `database/migracion-002-moderacion.sql`, una vez: denuncias y moderación.
3. En el Administrador de archivos, copia `api/config.example.php` como `api/config.php` y pon el host, base, usuario y clave.
4. Abre `https://TU-DOMINIO/api/index.php?r=salud`: debe responder `{"ok":true,"db":true}`.
5. En la app, el panel "Explorar" muestra **☁️ Base de datos conectada**.

En local (XAMPP): `mysql -u root < database/schema.sql`, crea `api/config.php` y sirve con `php -S 127.0.0.1:8000`.

### Moderación de rutas y reportes

- Cualquier persona puede denunciar (🚩) una ruta comunitaria o un reporte, una vez.
  Con **3 denuncias de personas distintas** se oculta para todos hasta que alguien la revise.
- Una ruta queda **validada** con 3 confirmaciones de personas distintas, o **verificada**
  cuando un moderador la aprueba (entonces las denuncias ya no la ocultan).
- Nombres y reportes con enlaces o números de teléfono se rechazan (anti-spam).
- Para nombrar moderador a una cuenta, en phpMyAdmin → SQL:
  `UPDATE usuarios SET es_admin = 1 WHERE clave = 'nombre_en_minusculas';`
- El moderador entra a `https://TU-DOMINIO/moderacion.html` con su usuario y PIN para
  aprobar, ocultar o borrar. Cada acción queda en la tabla `moderacion_log`.

### Ver cuánta gente usa Vibes

La analítica no usa cookies ni guarda IPs: solo suma conteos por día. En phpMyAdmin → SQL:

```sql
SELECT dia,
       SUM(cuenta * (evento = 'visitante'))   AS visitantes_unicos,
       SUM(cuenta * (evento = 'visita'))      AS visitas,
       SUM(cuenta * (evento = 'planificar'))  AS viajes_planificados,
       SUM(cuenta * (evento = 'reporte'))     AS reportes,
       SUM(cuenta * (evento = 'grabar_ruta')) AS rutas_grabadas,
       SUM(cuenta * (evento = 'registro'))    AS cuentas_nuevas
FROM estadisticas GROUP BY dia ORDER BY dia DESC LIMIT 30;
```

Las páginas `privacidad.html` y `terminos.html` cumplen la Ley 29733; antes de difundir la app,
reemplaza en ambas el texto **[correo de contacto del equipo]**.

## Documentación

- [docs/INGENIERIA.md](docs/INGENIERIA.md): requerimientos, arquitectura, algoritmos, modelo de datos y pruebas.
- [docs/INFORME.md](docs/INFORME.md): Lean Canvas, modelo de negocio, informe técnico, ingeniería de software y sistemas de información.
- [docs/SUSTENTACION.md](docs/SUSTENTACION.md): respuestas para la sustentación.
- [IA_Y_PROMPTS.md](IA_Y_PROMPTS.md): IA usada, skills e historial de prompts (requisito del concurso).

## Fase 2 (ideas del equipo)

- Backend (Node/Express o Laravel + MySQL) para compartir los reportes entre usuarios en tiempo real.
- Rutas aprendidas automáticamente con el GPS de los pasajeros (crowdsourcing).
- App en quechua, aymara e inglés; avisos por voz.
- Panel para municipalidad / SUTRAN: mapa de calor de demanda y accidentes.
- Pago con Yape/Plin por QR y pasaje estudiantil digital.
- Modo Candelaria: rutas alternas y calles cerradas durante la fiesta.
- Verificación de placas y botón de pánico / compartir viaje.

## Créditos

Mapa © OpenStreetMap y CARTO · Ruteo: OSRM · Clima: Open-Meteo · Leaflet.
