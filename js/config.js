/**
 * config.js — Configuración central SIN secretos.
 * Los contratos salen del Swagger real: https://13-218-5-111.sslip.io/docs
 * El token de sesión se obtiene en tiempo de ejecución (POST /auth/login o POST /publico/prueba)
 * y solo vive en memoria; nunca se escribe en este archivo ni en el repositorio.
 */
export const CONFIG = Object.freeze({
  API_BASE_URL: 'https://13-218-5-111.sslip.io',
  WS_BASE_URL: 'wss://13-218-5-111.sslip.io/ws/vehiculos', // + /{id_vehiculo}?token=<Bearer>
  SWAGGER_URL: 'https://13-218-5-111.sslip.io/docs',
  ORIGEN: 'WEB-CV',            // campo "origen" del movimiento (máx. 30 caracteres)
  MODO_MOVIMIENTO: 'continuo', // toque | continuo | mantener (el backend lo fuerza a "toque" para invitados)
  TIMEOUT_MS: 5000,
  SALUD_CADA_MS: 15000,
  CORRELACION_MS: 4000,        // ventana para emparejar HTTP aceptado ↔ evento WSS "movimiento"

  WS: Object.freeze({ PING_MS: 20000, REINTENTOS: 5, ESPERA_BASE_MS: 1000, ESPERA_MAX_MS: 15000 }),

  MEDIAPIPE: Object.freeze({
    VERSION: '0.10.14',
    BUNDLE: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
    WASM: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    MODELO: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    NUM_MANOS: 2,
    MIN_DETECCION: 0.6,
    MIN_PRESENCIA: 0.5,
    MIN_SEGUIMIENTO: 0.5,
  }),

  CAMARA: Object.freeze({ ANCHO: 1280, ALTO: 720, ESPEJO: true }),

  // MediaPipe asume imagen espejo (selfie); como le pasamos el fotograma original, invierte la etiqueta.
  INVERTIR_LATERALIDAD: true,
});

/** Umbrales del motor de gestos (ajustables; ver tabla en README). */
export const UMBRALES = Object.freeze({
  DEDO_EXTENDIDO_GRADOS: 150,  // ángulo MCP-PIP-TIP mayor ⇒ dedo extendido
  DEDO_DOBLADO_GRADOS: 120,    // menor ⇒ doblado; entre ambos ⇒ dudoso
  PULGAR_EXTENDIDO: 0.55,      // distancia 4→5 / palma
  PINZA_CERRADA: 0.30,         // distancia 4→8 / palma para CERRAR_PALA
  PINZA_HISTERESIS: 0.08,
  INCLINACION_GRADOS: 25,      // giro del vector 0→9 respecto al neutro
  INCLINACION_HISTERESIS: 8,
  ZONA_MUERTA_GRADOS: 12,
  INCLINACION_MAXIMA: 75,      // más allá ⇒ mano invertida/fuera de rango ⇒ AMBIGUO
  CABECEO: 0.30,               // (z9 - z0)/palma respecto al neutro
  CABECEO_HISTERESIS: 0.08,
  ZONA_MUERTA_CABECEO: 0.12,
  PULGAR_DIRECCION: 0.35,      // |dx 2→4| / palma para ROTAR
});

export const TIEMPOS = Object.freeze({ ESTABLE_MS: 250, PERDIDA_MS: 200 });

/** Gesto → nombre real del catálogo (GET /vehiculos/{id}/comandos). id_comando/codigo se resuelven en vivo. */
export const MAPA_GESTOS = Object.freeze({
  INCLINAR_ADELANTE: 'AVANZAR',
  INCLINAR_ATRAS: 'RETROCEDER',
  INCLINAR_IZQUIERDA: 'GIRAR_IZQUIERDA',
  INCLINAR_DERECHA: 'GIRAR_DERECHA',
  INDICE: 'SUBIR_BRAZO',
  INDICE_MEDIO: 'BAJAR_BRAZO',
  PALMA_ABIERTA: 'ABRIR_PALA',
  PINZA: 'CERRAR_PALA',
  PULGAR_IZQUIERDA: 'ROTAR_IZQUIERDA',
  PULGAR_DERECHA: 'ROTAR_DERECHA',
  AMBOS_PUNOS: 'DETENER',
});

export const COMANDO_PARADA = 'DETENER';
