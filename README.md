# Práctica 5.1 · Visión por computadora para IoT

Aplicación web independiente que detecta **21 landmarks por mano (2 manos)** con MediaPipe Hand Landmarker, interpreta gestos y los traduce a comandos **reales** del catálogo del vehículo IoT (FastAPI en AWS EC2 + RDS). La validación termina en el **evento WSS**: no se conecta hardware ni se modifica CONTROL ni el backend.

## Arquitectura

La app parte de la plataforma **CONTROL + MONITOREO + ADMINISTRACIÓN** (prácticas 4.x), con su diseño y todos sus controles: RC Clásico, Gamepad, Joystick, Demon · Voz, rutinas DEMO, bitácora, monitoreo e invitado. La práctica 5.1 agrega una quinta fuente de control, **Gestos · Cámara**, que aparece en «Elige tu control». El repositorio original de CONTROL no se modificó.

```
Cámara (cv/camera.js) → Hand Landmarker (cv/hand-tracker.js) → Motor de gestos PURO (cv/gesture-engine.js)
   → Filtro temporal + arbitraje + estados (cv/command-controller.js)
   → Adaptador (vistas/gestos.js) → cliente REST de CONTROL (servicios/api.js) → POST /vehiculos/{id}/movimientos
   → evento WSS «movimiento» en el socket compartido de CONTROL (servicios/socket.js)
```

| Archivo | Responsabilidad |
|---|---|
| `assets/js/cv/config-cv.js` | MediaPipe, umbrales, tiempos y mapa gesto→comando (sin secretos; la API y el WSS salen de `config.js`) |
| `assets/js/cv/camera.js` | `getUserMedia({video, audio:false})` y liberación de los tracks |
| `assets/js/cv/hand-tracker.js` | `@mediapipe/tasks-vision@0.10.14`, modo VIDEO, `numHands: 2`, solo procesa fotogramas nuevos |
| `assets/js/cv/gesture-engine.js` | Geometría y clasificación (función pura, sin DOM ni red) |
| `assets/js/cv/command-controller.js` | Gesto estable 250 ms, pérdida de seguimiento 200 ms, DETENER prioritario y estados (sin DOM) |
| `assets/js/vistas/gestos.js` | Vista, dibujo de los 21 puntos, adaptador de comandos y fuente de control exclusiva |
| `assets/css/gestos.css` | Estilos de la vista con los mismos tokens que CONTROL |
| Resto de `assets/` | Plataforma CONTROL (servicios, vistas, monitoreo y administración) |

**Fuente de control exclusiva:** al elegir otro control, cambiar de vista o de vehículo, ocultar la pestaña o cerrar sesión, se envía DETENER y se apaga la cámara.

## Contratos reales (Swagger: https://32-194-96-99.sslip.io/docs)

| Uso | Método y ruta | Auth | Respuesta |
|---|---|---|---|
| Salud API | `GET /salud` | — | `{"api":"disponible", ...}` |
| Diagnóstico RDS | `GET /salud/rds` | — | `{"rds":"disponible","latencia_ms":…}` / 503 |
| Iniciar sesión | `POST /auth/login` `{correo,password}` | — | `{token, expira_en_s, usuario}` · 401/429 |
| Prueba invitado | `POST /publico/prueba` `{id_modelo}` | — | `{token, id_vehiculo, comandos, …}` (5 min) |
| Vehículos | `GET /vehiculos` | Bearer | lista |
| Catálogo | `GET /vehiculos/{id}/comandos` | Bearer | `[{id_comando,nombre,codigo,activo}]` |
| Movimiento | `POST /vehiculos/{id}/movimientos` `{id_comando, origen, modo}` | Bearer | 200 `ResultadoMovimiento` (acuse, **no** ejecución física) · 401/403/404/409 |
| Eventos | `wss://32-194-96-99.sslip.io/ws/vehiculos/{id}?token=` | token | `estado_actual`, `movimiento`, `error`, `pong`… Cierres 4401/4403/4404 |

Los `id_comando` y `codigo` **no se escriben en el código**: se leen del catálogo en vivo y se mapean por nombre.

## Tabla de gestos (umbrales en `config.js`)

| Mano | Gesto | Geometría | Comando |
|---|---|---|---|
| Izquierda | Palma abierta inclinada al frente | cabeceo `(z0−z9)/palma` − neutro ≥ 0.30 (histéresis 0.08) | AVANZAR |
| Izquierda | Palma inclinada atrás | ≤ −0.30 | RETROCEDER |
| Izquierda | Palma girada a la izquierda / derecha | ángulo vector 0→9 − neutro ≥ 25° (histéresis 8°, zona muerta 12°, > 75° = ambiguo) | GIRAR_IZQUIERDA / GIRAR_DERECHA |
| Derecha | Solo índice | ángulo MCP‑PIP‑TIP ≥ 150° extendido, ≤ 120° doblado | SUBIR_BRAZO |
| Derecha | Índice + medio (V) | | BAJAR_BRAZO |
| Derecha | Palma abierta | 5 dedos extendidos | ABRIR_PALA |
| Derecha | Pinza (OK) | distancia 4–8 / palma 0–9 ≤ 0.30 | CERRAR_PALA |
| Derecha | Pulgar a la izq. / der. | `(x4 − x2)/palma` ≥ 0.35 con 4 dedos doblados | ROTAR_IZQUIERDA / ROTAR_DERECHA |
| Ambas | Dos puños | | DETENER (inmediato) |

Puño derecho = neutro. Se exigen ambas manos a la vista: perder una por 200 ms ⇒ DETENER.

## Control seguro

- Estados: `DESARMADO → LOCAL` (al iniciar cámara, simulación) `→ ARMADO ⇄ ENVIANDO`, `ERROR` (rearme manual).
- Envío solo por **transición estable** (250 ms); un movimiento activo; cambio de dirección ⇒ DETENER y volver a neutro.
- Tras cualquier STOP no se reanuda solo; respuestas tardías se ignoran (contador de generación).
- Falla HTTP/WSS/API, cámara cerrada o pestaña oculta ⇒ desarma e intenta DETENER si hay canal. **No se afirma detención física**: una conexión real requiere watchdog en el ESP32.

## Instalación local

```bash
npm test          # 24 pruebas unitarias (geometría y controlador) con Node ≥ 20
npm start         # http://localhost:5500 (o Live Server de VS Code)
```
La cámara exige HTTPS o `localhost`. Para llamar a la API desde localhost/Vercel, el origen debe estar en `CORS_ORIGENES` del servidor (ver abajo).

## Despliegue en Vercel

1. Add New Project → importar el repositorio → Framework **Other**, sin build, output `.`.
2. En el EC2 agregar el origen al `.env` y reiniciar:
   `CORS_ORIGENES=https://moy-gz04.github.io,https://<proyecto>.vercel.app`
   (CORS no es autenticación: las operaciones siguen exigiendo Bearer).

## Checklist de seguridad

- [x] HTTPS/WSS únicamente (el cliente rechaza URLs inseguras).
- [x] Sin claves AWS/RDS ni tokens en el repo; el token vive en memoria de la pestaña.
- [x] Video procesado solo en el navegador; no se graba ni se envía.
- [x] Datos remotos con `textContent`; IDs validados como enteros.
- [x] Movimientos solo por POST; GET solo consulta.
- [x] `Permissions-Policy: camera=(self)`, `nosniff`, `no-referrer`, `DENY` en `vercel.json`.

Integración con CONTROL: [docs/INTEGRACION.md](docs/INTEGRACION.md).
