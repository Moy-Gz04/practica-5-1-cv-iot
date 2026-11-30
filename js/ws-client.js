/**
 * ws-client.js — Sesión WSS de monitoreo: wss://<api>/ws/vehiculos/{id}?token=<Bearer>
 * Maneja open/message/error/close, ping de mantenimiento ("ping" → evento "pong") y reconexión con
 * espera creciente y límite. Al reconectar NO se reproducen comandos (eso lo decide app.js: exige rearme).
 * Eventos del backend: {evento, id_vehiculo, ..., timestamp}. Cierres: 4401 sesión · 4403 permiso · 4404 no existe.
 */
const CIERRES_DEFINITIVOS = new Set([4401, 4403, 4404, 1008]);

export class ClienteWs {
  constructor({ baseUrl, ping = 20000, reintentos = 5, esperaBase = 1000, esperaMax = 15000, WebSocketImpl = globalThis.WebSocket }) {
    if (!/^wss:\/\//.test(baseUrl) && !/^ws:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl)) throw new Error('El WebSocket debe usar WSS');
    Object.assign(this, { baseUrl, ping, reintentos, esperaBase, esperaMax, WebSocketImpl });
    this.ws = null;
    this.intento = 0;
    this.manual = false;
    this.handlers = { estado: [], evento: [], error: [] };
  }

  on(tipo, fn) { this.handlers[tipo].push(fn); return this; }
  _emitir(tipo, dato) { for (const fn of this.handlers[tipo]) fn(dato); }

  get abierto() { return this.ws?.readyState === 1; }

  conectar(idVehiculo, token) {
    this.idVehiculo = Number(idVehiculo);
    this.token = token;
    this.manual = false;
    this.intento = 0;
    this._abrir();
  }

  _abrir() {
    clearTimeout(this._reintento);
    const url = `${this.baseUrl}/${this.idVehiculo}?token=${encodeURIComponent(this.token)}`;
    this._emitir('estado', { estado: 'conectando', intento: this.intento });
    const ws = new this.WebSocketImpl(url);
    this.ws = ws;
    ws.onopen = () => {
      this.intento = 0;
      this._emitir('estado', { estado: 'abierto' });
      clearInterval(this._ping);
      this._ping = setInterval(() => { if (this.abierto) ws.send('ping'); }, this.ping);
    };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { this._emitir('error', { detalle: 'Mensaje WSS no JSON' }); return; }
      if (!msg || typeof msg.evento !== 'string') return;
      if (msg.id_vehiculo !== undefined && Number(msg.id_vehiculo) !== this.idVehiculo) return; // filtra por vehículo
      this._emitir('evento', { ...msg, recibidoEn: Date.now() });
    };
    ws.onerror = () => this._emitir('error', { detalle: 'Error de WebSocket' });
    ws.onclose = (e) => {
      clearInterval(this._ping);
      if (this.ws !== ws) return;
      this._emitir('estado', { estado: 'cerrado', codigo: e.code, razon: e.reason, manual: this.manual });
      if (this.manual || CIERRES_DEFINITIVOS.has(e.code)) return;
      if (this.intento >= this.reintentos) { this._emitir('estado', { estado: 'agotado' }); return; }
      const espera = Math.min(this.esperaMax, this.esperaBase * 2 ** this.intento);
      this.intento++;
      this._emitir('estado', { estado: 'reintentando', espera, intento: this.intento });
      this._reintento = setTimeout(() => this._abrir(), espera);
    };
  }

  cerrar() {
    this.manual = true;
    clearTimeout(this._reintento);
    clearInterval(this._ping);
    if (this.ws && this.ws.readyState <= 1) this.ws.close(1000, 'cierre manual');
  }
}
