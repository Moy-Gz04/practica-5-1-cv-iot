/**
 * ui.js — Todo el acceso al DOM. Los datos remotos se escriben SIEMPRE con textContent (nunca innerHTML).
 */
import { CONEXIONES_MANO } from './hand-tracker.js';

const $ = (id) => document.getElementById(id);
const MAX_CONSOLA = 40;

export const ui = {
  el: {
    video: $('video'), capa: $('capa'), aviso: $('aviso-lienzo'),
    btnCamara: $('btn-camara'), btnCalibrar: $('btn-calibrar'), btnArmar: $('btn-armar'),
    btnDetener: $('btn-detener'), btnLateralidad: $('btn-lateralidad'),
    formLogin: $('form-login'), correo: $('correo'), password: $('password'), btnInvitado: $('btn-invitado'),
    sesionActiva: $('sesion-activa'), vehiculo: $('vehiculo'), btnSalir: $('btn-salir'),
    notaSesion: $('nota-sesion'), notaModo: $('nota-modo'),
  },

  indicador(nombre, estado, texto) {
    document.querySelector(`[data-ind="${nombre}"]`).dataset.estado = estado;
    $(`ind-${nombre}`).textContent = texto;
  },

  estadoMaquina(estado) {
    const chip = $('estado');
    chip.textContent = estado;
    chip.dataset.estado = estado;
    const notas = {
      DESARMADO: 'Inicia la cámara para interpretar gestos.',
      LOCAL: 'Modo local: los gestos se interpretan y simulan; no se envía nada.',
      ARMADO: 'Envío habilitado: cada gesto estable genera UNA solicitud HTTP.',
      ENVIANDO: 'Solicitud en curso…',
      ERROR: 'Error: el envío quedó deshabilitado. Revisa la consola y vuelve a habilitarlo manualmente.',
    };
    this.el.notaModo.textContent = notas[estado] ?? '';
    const armado = estado === 'ARMADO' || estado === 'ENVIANDO';
    this.el.btnArmar.textContent = armado ? 'Deshabilitar envío' : estado === 'ERROR' ? 'Reconocer error' : 'Habilitar envío';
    this.el.btnArmar.setAttribute('aria-pressed', String(armado));
    this.el.btnArmar.classList.toggle('btn-success', armado);
    this.el.btnArmar.classList.toggle('btn-outline-success', !armado);
  },

  lectura(id, texto) { $(id).textContent = texto ?? '—'; },
  progreso(v) { $('g-progreso').style.width = `${Math.round(v * 100)}%`; },

  log(texto, nivel = '') {
    const li = document.createElement('li');
    const t = document.createElement('time');
    t.textContent = new Date().toLocaleTimeString('es-MX', { hour12: false });
    li.append(t, document.createTextNode(texto));
    if (nivel) li.className = nivel;
    const ol = $('consola');
    ol.prepend(li);
    while (ol.children.length > MAX_CONSOLA) ol.lastElementChild.remove();
  },

  leyenda(filas, catalogo, activo) {
    const tbody = $('leyenda');
    tbody.replaceChildren(...filas.map(([mano, gesto, simbolo, comando]) => {
      const tr = document.createElement('tr');
      if (simbolo === activo) tr.className = 'activo';
      const real = catalogo?.find((c) => c.nombre === comando);
      [mano, gesto, real ? `${comando} (#${real.codigo})` : comando].forEach((txt, i) => {
        const td = document.createElement('td');
        td.textContent = txt;
        if (i === 2 && catalogo && !real) { td.className = 'falta'; td.title = 'No existe en el catálogo de este vehículo'; }
        tr.append(td);
      });
      return tr;
    }));
  },

  sesion(activa, texto) {
    this.el.formLogin.hidden = activa;
    this.el.sesionActiva.hidden = !activa;
    this.el.notaSesion.textContent = texto;
  },

  vehiculos(lista, seleccionado) {
    this.el.vehiculo.replaceChildren(...lista.map((v) => {
      const o = document.createElement('option');
      o.value = String(v.id_vehiculo);
      o.textContent = `#${v.id_vehiculo} · ${v.nombre}`;
      o.selected = v.id_vehiculo === seleccionado;
      return o;
    }));
  },

  camaraEncendida(encendida, espejo) {
    this.el.aviso.hidden = encendida;
    this.el.video.classList.toggle('espejo', espejo);
    this.el.btnCamara.textContent = encendida ? 'Cerrar cámara' : 'Iniciar cámara';
    this.el.btnCalibrar.disabled = !encendida;
  },

  ajustarCapa(ancho, alto) {
    this.el.capa.width = ancho;
    this.el.capa.height = alto;
  },

  limpiarCapa() {
    const c = this.el.capa;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
  },

  /** Dibuja 21 puntos + conexiones por mano. Las coordenadas se espejan a mano; el texto no queda invertido. */
  dibujarManos(manos, espejo) {
    const c = this.el.capa, ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    const px = (p) => [(espejo ? 1 - p.x : p.x) * W, p.y * H];
    const escala = Math.max(1, W / 640);
    for (const mano of manos) {
      const color = mano.lado === 'Left' ? '#38bdf8' : mano.lado === 'Right' ? '#f59e0b' : '#e5e7eb';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 * escala;
      ctx.beginPath();
      for (const [a, b] of CONEXIONES_MANO) {
        const [x1, y1] = px(mano.landmarks[a]); const [x2, y2] = px(mano.landmarks[b]);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      mano.landmarks.forEach((p, i) => {
        const [x, y] = px(p);
        ctx.fillStyle = i === 0 || i === 9 ? '#ffffff' : color;
        ctx.beginPath(); ctx.arc(x, y, (i === 0 ? 5 : 3.5) * escala, 0, Math.PI * 2); ctx.fill();
      });
      const [wx, wy] = px(mano.landmarks[0]);
      const texto = `${mano.lado === 'Left' ? 'Izquierda' : mano.lado === 'Right' ? 'Derecha' : '?'} · ${mano.gesto}`;
      ctx.font = `600 ${14 * escala}px system-ui, sans-serif`;
      const ancho = ctx.measureText(texto).width + 12 * escala;
      ctx.fillStyle = 'rgba(11,18,32,.8)';
      ctx.fillRect(wx - ancho / 2, wy + 10 * escala, ancho, 22 * escala);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.fillText(texto, wx, wy + 26 * escala);
    }
  },
};
