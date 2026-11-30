/**
 * api-client.js — Cliente REST del backend FastAPI (contratos de /docs). Fetch + async/await, timeout,
 * errores tipados y validación de JSON. GET solo consulta; los movimientos van por POST.
 * El token Bearer vive solo en memoria (no localStorage) y nunca se registra en la consola.
 */
export class ErrorApi extends Error {
  /** @param {'timeout'|'red'|'http'|'json'|'validacion'} tipo */
  constructor(tipo, mensaje, status = null) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.tipo = tipo;
    this.status = status;
  }
}

export class ClienteApi {
  constructor({ baseUrl, timeoutMs = 5000, fetchImpl = globalThis.fetch?.bind(globalThis) }) {
    if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl)) {
      throw new Error('La API debe usar HTTPS');
    }
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    this.token = null;
  }

  setToken(token) { this.token = token || null; }
  get autenticado() { return Boolean(this.token); }

  async solicitar(metodo, ruta, { cuerpo, auth = true, timeoutMs = this.timeoutMs, keepalive = false } = {}) {
    const ctrl = new AbortController();
    const temporizador = setTimeout(() => ctrl.abort(), timeoutMs);
    const headers = { Accept: 'application/json' };
    if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    let resp;
    try {
      resp = await this.fetch(this.baseUrl + ruta, {
        method: metodo, headers, signal: ctrl.signal, keepalive, cache: 'no-store',
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
    } catch (err) {
      // Abortar NO garantiza que el servidor no haya procesado la orden.
      if (err?.name === 'AbortError') throw new ErrorApi('timeout', `Sin respuesta en ${timeoutMs} ms (${metodo} ${ruta})`);
      throw new ErrorApi('red', `Red no disponible o CORS (${metodo} ${ruta})`);
    } finally {
      clearTimeout(temporizador);
    }
    let datos = null;
    const texto = await resp.text();
    if (texto) {
      try { datos = JSON.parse(texto); } catch { throw new ErrorApi('json', `Respuesta no JSON (HTTP ${resp.status})`, resp.status); }
    }
    if (!resp.ok) {
      const detalle = typeof datos?.detail === 'string' ? datos.detail : `HTTP ${resp.status}`;
      throw new ErrorApi('http', detalle, resp.status);
    }
    return { status: resp.status, datos };
  }

  // ---- Sistema (sin autenticación) ----
  salud() { return this.solicitar('GET', '/salud', { auth: false }); }
  saludRds() { return this.solicitar('GET', '/salud/rds', { auth: false }); }
  catalogoPublico() { return this.solicitar('GET', '/publico/catalogo', { auth: false }); }

  // ---- Autenticación ----
  async login(correo, password) {
    const { datos } = await this.solicitar('POST', '/auth/login', { cuerpo: { correo, password }, auth: false });
    if (typeof datos?.token !== 'string') throw new ErrorApi('validacion', 'Login sin token');
    this.setToken(datos.token);
    return datos;
  }
  async iniciarPrueba(idModelo) {
    const { datos } = await this.solicitar('POST', '/publico/prueba', { cuerpo: { id_modelo: entero(idModelo, 'id_modelo') }, auth: false });
    if (typeof datos?.token !== 'string') throw new ErrorApi('validacion', 'Prueba sin token');
    this.setToken(datos.token);
    return datos;
  }
  async cerrarSesion({ invitado = false, keepalive = false } = {}) {
    if (!this.token) return;
    try {
      if (invitado) await this.solicitar('DELETE', '/publico/prueba', { keepalive });
      else await this.solicitar('POST', '/auth/logout', { keepalive });
    } finally { this.setToken(null); }
  }

  // ---- Vehículos y catálogo ----
  async vehiculos() {
    const { datos } = await this.solicitar('GET', '/vehiculos');
    if (!Array.isArray(datos)) throw new ErrorApi('validacion', 'Lista de vehículos inválida');
    return datos;
  }
  async comandos(idVehiculo) {
    const { datos } = await this.solicitar('GET', `/vehiculos/${entero(idVehiculo, 'id_vehiculo')}/comandos`);
    if (!Array.isArray(datos) || !datos.every(esComando)) throw new ErrorApi('validacion', 'Catálogo de comandos inválido');
    return datos;
  }
  async estado(idVehiculo) {
    return (await this.solicitar('GET', `/vehiculos/${entero(idVehiculo, 'id_vehiculo')}/estado`)).datos;
  }

  /** POST /vehiculos/{id}/movimientos {id_comando, origen, modo} → ResultadoMovimiento (acuse, no ejecución física). */
  async mover(idVehiculo, idComando, origen, modo, opciones = {}) {
    const cuerpo = { id_comando: entero(idComando, 'id_comando'), origen: String(origen).slice(0, 30), modo };
    if (!['toque', 'continuo', 'mantener'].includes(modo)) throw new ErrorApi('validacion', 'modo inválido');
    const r = await this.solicitar('POST', `/vehiculos/${entero(idVehiculo, 'id_vehiculo')}/movimientos`, { cuerpo, ...opciones });
    if (!r.datos || r.datos.id_comando !== cuerpo.id_comando) throw new ErrorApi('validacion', 'Respuesta de movimiento inconsistente', r.status);
    return r;
  }
}

function entero(v, nombre) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ErrorApi('validacion', `${nombre} inválido`);
  return n;
}

function esComando(c) {
  return c && Number.isInteger(c.id_comando) && typeof c.nombre === 'string' && Number.isInteger(c.codigo);
}

/**
 * Adaptador de comandos: traduce NOMBRE del catálogo → id_comando real y llama a mover().
 * Es la pieza que CONTROL puede reutilizar con su propio ClienteApi (mismo contrato, sin duplicarlo).
 */
export function crearAdaptadorComandos({ api, idVehiculo, catalogo, origen, modo, alEnviar = () => {} }) {
  const porNombre = new Map(catalogo.filter((c) => c.activo !== false).map((c) => [c.nombre, c]));
  const adaptador = async (nombre) => {
    const c = porNombre.get(nombre);
    if (!c) throw new ErrorApi('validacion', `El comando ${nombre} no existe o está inactivo en el catálogo`);
    const t0 = performance.now();
    alEnviar({ nombre, id_comando: c.id_comando, codigo: c.codigo, t0 });
    const r = await api.mover(idVehiculo, c.id_comando, origen, modo);
    return { ...r, latenciaMs: Math.round(performance.now() - t0), comando: c };
  };
  adaptador.tiene = (nombre) => porNombre.has(nombre);
  adaptador.comando = (nombre) => porNombre.get(nombre) ?? null;
  return adaptador;
}
