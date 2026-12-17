/* Panel de administración (frontend/js/pages/admin.js)
 *
 * - Acceso con usuario y contraseña (la sesión va en una cookie HttpOnly: este script no la ve).
 * - "Añadir tiempo manual" y "Editar entrada" usan el mismo formulario (<template id="t-entrada">).
 * - Los datos nunca se insertan como HTML: siempre textContent / new Option(). La validación
 *   de verdad la hace el servidor; aquí solo se muestran sus errores junto a cada campo.
 */

const $ = (id) => document.getElementById(id);
const numero = new Intl.NumberFormat('es-ES');

/** Crea un elemento con propiedades (nunca innerHTML) e hijos (texto o nodos). */
function el(tag, props = {}, ...hijos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...hijos.filter((h) => h != null && h !== ''));
  return e;
}

const CAMPOS = ['nombre', 'sexo', 'anio_nacimiento', 'club', 'clase', 'distancia', 'estilo', 'piscina_m', 'tiempo',
  'estado', 'fecha_prueba', 'competicion', 'competicion_nombre', 'sede', 'categoria', 'posicion', 'puntos'];
// Al encadenar varias altas de la misma competición, estos campos se conservan.
const SE_CONSERVAN = ['competicion', 'competicion_nombre', 'sede', 'fecha_prueba', 'piscina_m'];
const FUENTES = { manual: 'Manual', solicitud: 'Solicitud', wps: 'WPS', myparaswim: 'MyParaSwim' };

/* ---------- API ---------- */

class ErrorApi extends Error {
  constructor(estado, datos) {
    super(datos?.error || (estado ? `Error ${estado}` : 'No se ha podido conectar con el servidor.'));
    this.estado = estado;
    this.campos = datos?.campos;
  }
}

async function api(ruta, { metodo = 'GET', cuerpo } = {}) {
  const opciones = { method: metodo, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (cuerpo !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(cuerpo);
  }
  let r;
  try { r = await fetch(`/api/admin/${ruta}`, opciones); }
  catch { throw new ErrorApi(0, null); }
  const datos = await r.json().catch(() => null);
  if (r.status === 401 && ruta !== 'login') mostrarLogin('Tu sesión ha caducado. Vuelve a entrar.');
  if (!r.ok) throw new ErrorApi(r.status, datos);
  return datos;
}

const enc = encodeURIComponent;

/* ---------- estado y vistas ---------- */

const estado = { competiciones: null, nadador: null, entradas: [], editando: null, panelListo: false };

function mostrarLogin(mensaje = '') {
  $('ad-cargando').hidden = true;
  $('ad-panel').hidden = true;
  $('ad-login').hidden = false;
  $('login-msg').textContent = mensaje;
  $('login-msg').className = mensaje ? 'ad-msg error' : 'ad-msg';
  $('f-login').elements.usuario.focus();
}

async function mostrarPanel() {
  $('ad-cargando').hidden = true;
  $('ad-login').hidden = true;
  $('ad-panel').hidden = false;
  actualizarImportar();
  actualizarSolicitudes();
  if (estado.panelListo) return;
  try {
    estado.competiciones = await api('competiciones');
  } catch (e) {
    $('alta-form').replaceChildren(el('p', { className: 'ad-msg error', textContent: e.message }));
    return;
  }
  estado.panelListo = true;
  prepararAlta();
}

/* ---------- formulario de entrada ---------- */

function crearFormulario(contenedor, { textoGuardar, alGuardar, alEliminar, textoEliminar }) {
  const form = $('t-entrada').content.firstElementChild.cloneNode(true);
  const sel = form.elements.competicion;
  for (const c of estado.competiciones) {
    sel.append(new Option([c.fecha, c.nombre, c.sede].filter(Boolean).join(' · '), c.id));
  }
  sel.addEventListener('change', () => cambiaCompeticion(form, true));
  form.querySelector('[data-accion="guardar"]').textContent = textoGuardar;
  form.elements.fecha_prueba.max = new Date().toISOString().slice(0, 10);

  const eliminar = form.querySelector('[data-accion="eliminar"]');
  if (alEliminar) {
    eliminar.hidden = false;
    if (textoEliminar) eliminar.textContent = textoEliminar;
    eliminar.addEventListener('click', () => enviar(form, alEliminar));
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    enviar(form, () => alGuardar(leer(form)));
  });
  contenedor.replaceChildren(form);
  cambiaCompeticion(form, false);
  return form;
}

/** Muestra u oculta los campos de "otra competición" y, al elegir una de la lista, rellena fecha y piscina. */
function cambiaCompeticion(form, rellenar) {
  const comp = estado.competiciones.find((c) => c.id === form.elements.competicion.value);
  form.querySelectorAll('[data-otra]').forEach((l) => { l.hidden = Boolean(comp); });
  if (!comp || !rellenar) return;
  if (comp.fecha) form.elements.fecha_prueba.value = comp.fecha;
  if (comp.piscina_m) form.elements.piscina_m.value = comp.piscina_m;
}

const leer = (form) => Object.fromEntries(CAMPOS.map((k) => [k, form.elements[k].value.trim()]));

function rellenar(form, datos) {
  for (const k of CAMPOS) {
    const campo = form.elements[k];
    const valor = datos[k] ?? '';
    // En un <select>, un valor que no está entre las opciones se queda en blanco (lo marcará la validación).
    campo.value = valor;
  }
  // Una competición que ya no está en la lista se trata como "otra".
  if (datos.competicion && form.elements.competicion.value !== datos.competicion) form.elements.competicion.value = '';
  cambiaCompeticion(form, false);
}

function mensaje(form, texto, tipo = '') {
  const p = form.querySelector('[data-msg]');
  p.textContent = texto;
  p.className = `ad-msg ${tipo}`;
}

function limpiarErrores(form) {
  form.querySelectorAll('[data-error]').forEach((s) => { s.textContent = ''; });
  form.querySelectorAll('.invalido').forEach((l) => l.classList.remove('invalido'));
}

function mostrarErrores(form, campos = {}) {
  let primero = null;
  for (const [k, texto] of Object.entries(campos)) {
    const s = form.querySelector(`[data-error="${CSS.escape(k)}"]`);
    if (!s) continue;
    s.textContent = texto;
    const label = s.closest('.ad-campo');
    label.classList.add('invalido');
    primero ??= label.querySelector('input, select');
  }
  primero?.focus();
}

/** Envía y gestiona botones, errores y mensajes. `accion` devuelve el texto de éxito (o null). */
async function enviar(form, accion) {
  const botones = form.querySelectorAll('button');
  limpiarErrores(form);
  mensaje(form, '');
  botones.forEach((b) => { b.disabled = true; });
  try {
    const ok = await accion();
    if (ok) mensaje(form, ok, 'ok');
  } catch (e) {
    if (e.estado === 401) return;
    mensaje(form, e.message, 'error');
    if (e.campos) mostrarErrores(form, e.campos);
  } finally {
    botones.forEach((b) => { b.disabled = false; });
  }
}

/* ---------- añadir tiempo manual ---------- */

function prepararAlta() {
  const form = crearFormulario($('alta-form'), {
    textoGuardar: 'Añadir tiempo',
    alGuardar: async (datos) => {
      await api('entradas', { metodo: 'POST', cuerpo: datos });
      const conservar = Object.fromEntries(SE_CONSERVAN.map((k) => [k, datos[k]]));
      form.reset();
      rellenar(form, conservar);
      form.elements.nombre.focus();
      return `Tiempo añadido: ${datos.nombre}, ${datos.distancia} m ${datos.estilo}${datos.tiempo ? `, ${datos.tiempo}` : ''}.`;
    },
  });
  autocompletarNadador(form);
}

/** Sugiere nadadores existentes al escribir el nombre y, al elegir uno, rellena sus datos. */
function autocompletarNadador(form) {
  const campo = form.elements.nombre;
  const lista = $('dl-nadadores');
  campo.setAttribute('list', 'dl-nadadores');
  let sugerencias = new Map(), espera, ultima = '';

  campo.addEventListener('input', () => {
    const elegido = sugerencias.get(campo.value);
    if (elegido) {
      for (const k of ['sexo', 'anio_nacimiento', 'club', 'clase']) {
        if (!form.elements[k].value && elegido[k]) form.elements[k].value = elegido[k];
      }
      return;
    }
    clearTimeout(espera);
    const q = campo.value.trim();
    if (q.length < 3 || q === ultima) return;
    espera = setTimeout(async () => {
      ultima = q;
      try {
        const hallados = await api(`nadadores?q=${enc(q)}`);
        sugerencias = new Map(hallados.map((n) => [n.nombre, n]));
        lista.replaceChildren(...hallados.map((n) => {
          const o = new Option(n.nombre);
          o.label = [n.anio_nacimiento, n.club, n.clase].filter(Boolean).join(' · ');
          return o;
        }));
      } catch { /* sin sugerencias: se puede escribir igualmente */ }
    }, 250);
  });
}

/* ---------- editar entrada ---------- */

function vistaEdicion(cual) {
  $('ed-busqueda').hidden = cual !== 'busqueda';
  $('ed-entradas').hidden = cual !== 'entradas';
  $('ed-editor').hidden = cual !== 'editor';
  window.scrollTo(0, 0);
}

let esperaBusqueda;
async function buscarNadadores() {
  const q = $('q-nadador').value.trim();
  if (q.length < 2) {
    $('ed-nadadores').replaceChildren();
    $('ed-estado').textContent = q ? 'Escribe al menos 2 letras.' : '';
    return;
  }
  try {
    const hallados = await api(`nadadores?q=${enc(q)}`);
    if ($('q-nadador').value.trim() !== q) return; // llegó tarde: ya se está buscando otra cosa
    $('ed-estado').textContent = !hallados.length ? 'No hay nadadores con ese nombre.'
      : hallados.length === 30 ? 'Se muestran los 30 primeros: afina la búsqueda.' : '';
    $('ed-nadadores').replaceChildren(...hallados.map((n) => {
      const detalle = [n.anio_nacimiento && `Nacido/a en ${n.anio_nacimiento}`, n.club, n.clase].filter(Boolean).join(' · ');
      const boton = el('button', { type: 'button', className: 'fila' },
        el('div', {}, el('strong', { textContent: n.nombre }), el('small', { textContent: detalle })),
        el('span', { className: 'etiqueta', textContent: `${numero.format(n.entradas)} entradas` }));
      boton.addEventListener('click', () => abrirNadador(n.clave));
      return el('li', {}, boton);
    }));
  } catch (e) {
    if (e.estado !== 401) $('ed-estado').textContent = e.message;
  }
}

async function abrirNadador(clave, aviso = '') {
  try {
    const { nombre, entradas } = await api(`entradas?nadador=${enc(clave)}`);
    estado.nadador = clave;
    estado.entradas = entradas;
    $('ed-nombre').textContent = nombre || 'Sin entradas';
    vistaEdicion('entradas');
    pintarEntradas(aviso);
    if (!aviso) $('ed-filtro').value = '';
  } catch (e) {
    if (e.estado !== 401) $('ed-estado').textContent = e.message;
  }
}

const sinTildes = (t) => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const textoPrueba = (x) => `${x.distancia} m ${x.estilo}`;
const textoComp = (x) => [x.competicion_nombre, x.sede && x.sede !== x.competicion_nombre ? x.sede : ''].filter(Boolean).join(' · ');

function pintarEntradas(aviso = '') {
  const palabras = sinTildes($('ed-filtro').value).split(/\s+/).filter(Boolean);
  const visibles = estado.entradas.filter((x) => {
    const t = sinTildes([x.fecha_prueba, textoPrueba(x), x.clase, x.estado, x.tiempo, textoComp(x), FUENTES[x.fuente] ?? x.fuente].join(' '));
    return palabras.every((p) => t.includes(p));
  });
  $('ed-cuenta').textContent = aviso || (estado.entradas.length
    ? `${numero.format(visibles.length)} de ${numero.format(estado.entradas.length)} entradas.`
    : 'Este nadador ya no tiene entradas.');
  $('ed-filas').replaceChildren(...visibles.map((x) => {
    const editar = el('button', { type: 'button', textContent: 'Editar' });
    editar.setAttribute('aria-label', `Editar ${textoPrueba(x)} del ${x.fecha_prueba}`);
    editar.addEventListener('click', () => abrirEditor(x));
    const fuente = FUENTES[x.fuente] ?? x.fuente;
    return el('tr', {},
      el('td', { className: 'nd-sec', textContent: x.fecha_prueba }),
      el('td', { textContent: textoPrueba(x) }),
      el('td', { className: 'nd-sec', textContent: x.piscina_m ? `${x.piscina_m} m` : '–' }),
      el('td', { textContent: x.clase || '–' }),
      el('td', { className: 'nd-tiempo', textContent: x.tiempo || '–' }),
      el('td', { className: 'nd-sec', textContent: x.estado }),
      el('td', { className: 'nd-sec', textContent: textoComp(x) }),
      el('td', { className: x.fuente === 'manual' ? 'ad-manual' : 'nd-sec', textContent: fuente }),
      el('td', {}, editar));
  }));
}

function abrirEditor(entrada) {
  estado.editando = entrada;
  $('ed-origen').textContent = `Origen: ${FUENTES[entrada.fuente] ?? entrada.fuente}. Los cambios quedan anotados en datos/cambios-admin.jsonl.`;
  const form = crearFormulario($('editar-form'), {
    textoGuardar: 'Guardar cambios',
    alGuardar: async (datos) => {
      await api(`entradas/${enc(entrada.id)}`, { metodo: 'PUT', cuerpo: datos });
      await abrirNadador(estado.nadador, 'Cambios guardados.');
      return null;
    },
    alEliminar: async () => {
      const resumen = `${textoPrueba(entrada)}, ${entrada.tiempo || entrada.estado}, ${entrada.fecha_prueba}`;
      if (!window.confirm(`¿Eliminar esta entrada de ${entrada.nombre}?\n\n${resumen}\n\nNo se puede deshacer desde la web.`)) return null;
      await api(`entradas/${enc(entrada.id)}`, { metodo: 'DELETE' });
      await abrirNadador(estado.nadador, 'Entrada eliminada.');
      return null;
    },
  });
  rellenar(form, entrada);
  vistaEdicion('editor');
  form.elements.nombre.focus();
}

/* ---------- solicitudes ("¿No ves tu tiempo?") ---------- */

const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const VACIO_SOLICITUDES = { pendiente: 'No hay solicitudes pendientes.', aceptada: 'No hay solicitudes aceptadas.', denegada: 'No hay solicitudes denegadas.', todas: 'Todavía no ha llegado ninguna solicitud.' };

/** Solo enlaces http(s): el servidor ya lo comprueba, pero un href nunca debe poder ser javascript:. */
function enlace(a, url) {
  if (/^https?:\/\//i.test(url)) a.href = url;
  else a.hidden = true;
}

function vistaSolicitudes(cual) {
  $('so-lista-vista').hidden = cual !== 'lista';
  $('so-revision').hidden = cual !== 'revision';
  window.scrollTo(0, 0);
}

async function actualizarSolicitudes(aviso = '') {
  try {
    const filtro = $('so-filtro').value;
    const { cuentas, solicitudes } = await api(`solicitudes?estado=${enc(filtro)}`);
    const n = cuentas.pendiente ?? 0;
    $('so-contador').hidden = !n;
    $('so-contador').textContent = numero.format(n);
    $('so-contador').title = `${n} pendientes`;
    $('so-estado').textContent = aviso || (solicitudes.length ? '' : VACIO_SOLICITUDES[filtro]);
    $('so-lista').replaceChildren(...solicitudes.map(tarjetaSolicitud));
  } catch (e) {
    if (e.estado !== 401) $('so-estado').textContent = e.message;
  }
}

function tarjetaSolicitud(s) {
  const li = $('t-solicitud').content.firstElementChild.cloneNode(true);
  const d = s.datos;
  const q = (sel) => li.querySelector(sel);
  q('[data-nombre]').textContent = [d.nombre, d.clase, d.anio_nacimiento].filter(Boolean).join(' · ');
  q('[data-prueba]').textContent = `${d.distancia} m ${d.estilo} · piscina ${d.piscina_m} m ·`;
  q('[data-tiempo]').textContent = d.tiempo;
  q('[data-detalle]').textContent = [d.fecha_prueba, [d.competicion_nombre, d.sede].filter(Boolean).join(', '), `recibida ${fechaHora(s.recibida)}`].join(' · ');
  if (s.existe) q('[data-existe]').textContent = `Posible duplicado: ya tiene este tiempo el ${s.existe.fecha} (${s.existe.competicion}).`;
  q('[data-revision]').textContent = s.estado === 'pendiente' ? ''
    : `Revisada el ${fechaHora(s.revisada)}${s.motivo ? ` · Motivo: ${s.motivo}` : ''}`;
  const est = q('[data-estado]');
  est.textContent = s.estado;
  est.classList.add(s.estado);
  enlace(q('[data-url]'), s.url);
  const revisar = q('[data-revisar]');
  revisar.hidden = s.estado !== 'pendiente';
  revisar.addEventListener('click', () => abrirSolicitud(s));
  return li;
}

async function abrirSolicitud(s) {
  if (!estado.competiciones) {
    try { estado.competiciones = await api('competiciones'); } catch (e) { $('so-estado').textContent = e.message; return; }
  }
  const filas = [['Recibida', fechaHora(s.recibida)]];
  const a = el('a', { textContent: s.url, target: '_blank', rel: 'noopener noreferrer nofollow' });
  enlace(a, s.url);
  filas.push(['Resultados', a]);
  if (s.contacto) filas.push(['Contacto', s.contacto]);
  if (s.comentario) filas.push(['Comentario', s.comentario]);
  if (s.existe) filas.push(['Aviso', `Posible duplicado: ya tiene este tiempo el ${s.existe.fecha} (${s.existe.competicion}).`]);
  $('so-meta').replaceChildren(...filas.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, v)]));

  const form = crearFormulario($('so-form'), {
    textoGuardar: 'Aceptar y añadir tiempo',
    textoEliminar: 'Denegar',
    alGuardar: async (datos) => {
      await api(`solicitudes/${enc(s.id)}/aceptar`, { metodo: 'POST', cuerpo: datos });
      vistaSolicitudes('lista');
      await actualizarSolicitudes('Solicitud aceptada: el tiempo ya está en la web.');
      return null;
    },
    alEliminar: async () => {
      const motivo = window.prompt('¿Denegar la solicitud? Motivo (opcional, queda anotado):', '');
      if (motivo === null) return null;
      await api(`solicitudes/${enc(s.id)}/denegar`, { metodo: 'POST', cuerpo: { motivo: motivo.slice(0, 300) } });
      vistaSolicitudes('lista');
      await actualizarSolicitudes('Solicitud denegada.');
      return null;
    },
  });
  rellenar(form, s.datos);
  vistaSolicitudes('revision');
  form.elements.nombre.focus();
}

/* ---------- fusionar duplicados ---------- */

const fusion = { pares: [], visibles: 30, origen: null, destino: null, hallados: [], cargado: false };
const resultadosTxt = (n) => `${numero.format(n)} ${n === 1 ? 'resultado' : 'resultados'}`;

async function cargarCandidatos(aviso = '') {
  const tipo = $('fu-tipo').value;
  fusion.cargado = true;
  if (!aviso) $('fu-estado').textContent = 'Buscando posibles duplicados…';
  try {
    const pares = await api(`fusion/candidatos?tipo=${enc(tipo)}`);
    if ($('fu-tipo').value !== tipo) return; // se cambió de tipo mientras tanto
    fusion.pares = pares;
    fusion.visibles = 30;
    pintarPares(aviso);
  } catch (e) {
    if (e.estado !== 401) $('fu-estado').textContent = e.message;
  }
  cargarAlias();
}

function pintarPares(aviso = '') {
  const total = fusion.pares.length;
  $('fu-estado').textContent = aviso || (total
    ? `${numero.format(total)}${total === 200 ? ' (o más)' : ''} posibles duplicados. Elige cuál se conserva o descarta el par.`
    : 'No hay posibles duplicados pendientes.');
  $('fu-pares').replaceChildren(...fusion.pares.slice(0, fusion.visibles).map(tarjetaPar));
  const resto = total - fusion.visibles;
  $('fu-mas').hidden = resto <= 0;
  $('fu-mas').textContent = `Mostrar más (${numero.format(resto)} restantes)`;
}

function tarjetaPar(p) {
  const li = $('t-par').content.firstElementChild.cloneNode(true);
  li.querySelector('[data-motivo]').textContent = p.motivo;
  for (const [lado, otro] of [['a', 'b'], ['b', 'a']]) {
    const e = p[lado];
    const caja = li.querySelector(`[data-lado="${lado}"]`);
    caja.querySelector('[data-nombre]').textContent = e.nombre;
    caja.querySelector('[data-detalle]').textContent = e.detalle;
    caja.querySelector('[data-n]').textContent = resultadosTxt(e.n);
    const boton = caja.querySelector('[data-conservar]');
    boton.setAttribute('aria-label', `Conservar «${e.nombre}» y fusionar en él «${p[otro].nombre}»`);
    boton.addEventListener('click', () => fusionar(p[otro], e));
  }
  li.querySelector('[data-descartar]').addEventListener('click', async () => {
    try {
      await api('fusion/descartar', { metodo: 'POST', cuerpo: { tipo: $('fu-tipo').value, a: p.a.clave, b: p.b.clave } });
      fusion.pares = fusion.pares.filter((x) => x !== p);
      pintarPares(`Descartado: «${p.a.nombre}» y «${p.b.nombre}» no se volverán a proponer.`);
    } catch (e) { if (e.estado !== 401) $('fu-estado').textContent = e.message; }
  });
  return li;
}

/** Fusiona `origen` en `destino` tras confirmar. Devuelve el texto del resultado (o null). */
async function fusionar(origen, destino) {
  const tipo = $('fu-tipo').value;
  const ok = window.confirm(`¿Fusionar «${origen.nombre}» (${resultadosTxt(origen.n)}) en «${destino.nombre}»?\n\n` +
    `«${origen.nombre}» desaparece y queda como alias de «${destino.nombre}» para los scrapers. ` +
    'Cada resultado cambiado guarda su valor original.');
  if (!ok) return null;
  try {
    const r = await api('fusion', { metodo: 'POST', cuerpo: { tipo, origen: origen.clave, destino: destino.clave } });
    const texto = `Fusionado: ${resultadosTxt(r.cambiados)} pasan a «${destino.nombre}»` +
      `${r.repetidos ? ` y se han quitado ${numero.format(r.repetidos)} repetidos` : ''}.`;
    fusion.origen = fusion.destino = null;
    fusion.hallados = [];
    $('fu-q').value = '';
    $('fu-resultados').replaceChildren();
    pintarSeleccion();
    $('fu-msg').textContent = '';
    if (tipo === 'competicion') api('competiciones').then((c) => { estado.competiciones = c; }).catch(() => {});
    await cargarCandidatos(texto);
    return texto;
  } catch (e) {
    if (e.estado !== 401) { $('fu-estado').textContent = e.message; $('fu-msg').textContent = e.message; }
    return null;
  }
}

let esperaFusion;
async function buscarFusion() {
  const q = $('fu-q').value.trim();
  if (q.length < 2) { fusion.hallados = []; pintarHallados(); return; }
  try {
    const hallados = await api(`fusion/buscar?tipo=${enc($('fu-tipo').value)}&q=${enc(q)}`);
    if ($('fu-q').value.trim() !== q) return;
    fusion.hallados = hallados;
    pintarHallados();
    $('fu-msg').textContent = hallados.length ? '' : 'No hay coincidencias.';
  } catch (e) { if (e.estado !== 401) $('fu-msg').textContent = e.message; }
}

function pintarHallados() {
  $('fu-resultados').replaceChildren(...fusion.hallados.map((e) => {
    const marcar = (rol, texto) => {
      const b = el('button', { type: 'button', textContent: texto });
      b.dataset.rol = rol;
      b.setAttribute('aria-pressed', String(fusion[rol]?.clave === e.clave));
      b.addEventListener('click', () => {
        fusion[rol] = fusion[rol]?.clave === e.clave ? null : e;
        const otro = rol === 'origen' ? 'destino' : 'origen';
        if (fusion[otro]?.clave === e.clave) fusion[otro] = null; // no puede ser las dos cosas
        pintarHallados();
        pintarSeleccion();
      });
      return b;
    };
    return el('li', { className: 'fila' },
      el('div', {}, el('strong', { textContent: e.nombre }), el('small', { textContent: [e.detalle, resultadosTxt(e.n)].filter(Boolean).join(' · ') })),
      el('div', { className: 'ad-marcar' }, marcar('origen', 'Desaparece'), marcar('destino', 'Se conserva')));
  }));
}

function pintarSeleccion() {
  $('fu-seleccion').hidden = !fusion.origen && !fusion.destino;
  $('fu-origen').textContent = fusion.origen?.nombre ?? '—';
  $('fu-destino').textContent = fusion.destino?.nombre ?? '—';
  $('fu-fusionar').disabled = !(fusion.origen && fusion.destino);
}

async function cargarAlias() {
  const tipo = $('fu-tipo').value;
  try {
    const todos = await api('fusion/alias');
    const lista = todos[tipo] ?? [];
    $('fu-nalias').textContent = numero.format(lista.length);
    $('fu-alias').replaceChildren(...[...lista].reverse().map((x) => {
      const quitar = el('button', { type: 'button', textContent: 'Quitar' });
      quitar.addEventListener('click', async () => {
        if (!window.confirm(`¿Quitar el alias «${x.de}» → «${x.a}»? Los scrapers dejarán de aplicarlo (la fusión ya hecha se mantiene).`)) return;
        try { await api('fusion/alias/quitar', { metodo: 'POST', cuerpo: { tipo, clave: x.clave } }); cargarAlias(); }
        catch (e) { if (e.estado !== 401) $('fu-msg').textContent = e.message; }
      });
      return el('li', { className: 'fila' },
        el('div', {}, el('strong', { textContent: `${x.de} → ${x.a}` }), el('small', { textContent: fechaHora(x.fecha) })), quitar);
    }));
  } catch { /* la lista de alias es secundaria */ }
}

/* ---------- editar competiciones ---------- */

const comps = { lista: [], editando: null };

async function cargarCompeticiones(aviso = '') {
  try {
    comps.lista = await api('competiciones');
    estado.competiciones = comps.lista;
    pintarCompeticiones(aviso);
  } catch (e) {
    if (e.estado !== 401) $('co-estado').textContent = e.message;
  }
}

function pintarCompeticiones(aviso = '') {
  const palabras = sinTildes($('co-filtro').value).split(/\s+/).filter(Boolean);
  const soloSin = $('co-sin-piscina').checked;
  const visibles = comps.lista.filter((c) => (!soloSin || !c.piscina_m) &&
    palabras.every((p) => sinTildes(`${c.fecha} ${c.nombre} ${c.sede}`).includes(p)));
  const sin = comps.lista.filter((c) => !c.piscina_m).length;
  $('co-estado').textContent = aviso || `${numero.format(visibles.length)} de ${numero.format(comps.lista.length)} competiciones` +
    `${sin ? ` · ${numero.format(sin)} sin piscina` : ' · todas tienen piscina'}.`;
  $('co-filas').replaceChildren(...visibles.map((c) => {
    const editar = el('button', { type: 'button', textContent: 'Editar' });
    editar.setAttribute('aria-label', `Editar ${c.nombre}`);
    editar.addEventListener('click', () => abrirCompeticion(c));
    return el('tr', {},
      el('td', { className: 'nd-sec', textContent: c.fecha }),
      el('td', { textContent: c.nombre }),
      el('td', { className: 'nd-sec', textContent: c.sede }),
      el('td', {}, c.piscina_m ? `${c.piscina_m} m` : el('span', { className: 'ad-sin-piscina', textContent: 'Sin piscina' })),
      el('td', { className: 'nd-sec', textContent: numero.format(c.resultados) }),
      el('td', {}, editar));
  }));
}

function abrirCompeticion(c) {
  comps.editando = c;
  const f = $('co-form');
  for (const k of ['nombre', 'fecha', 'sede', 'piscina_m']) f.elements[k].value = c[k] ?? '';
  f.elements.fecha.max = new Date().toISOString().slice(0, 10);
  limpiarErrores(f);
  mensaje(f, '');
  $('co-titulo').textContent = `Editar competición · ${numero.format(c.resultados)} resultados`;
  $('co-editor').hidden = false;
  window.scrollTo(0, $('co-editor').getBoundingClientRect().top + window.scrollY - 24);
  f.elements.nombre.focus();
}

/* ---------- perfiles de nadador ---------- */

const perfil = { actual: null };

let esperaPerfil;
async function buscarPerfiles() {
  const q = $('pe-q').value.trim();
  if (q.length < 2) { $('pe-lista').replaceChildren(); $('pe-estado').textContent = q ? 'Escribe al menos 2 letras.' : ''; return; }
  try {
    const hallados = await api(`nadadores?q=${enc(q)}`);
    if ($('pe-q').value.trim() !== q) return;
    $('pe-estado').textContent = hallados.length ? '' : 'No hay nadadores con ese nombre.';
    $('pe-lista').replaceChildren(...hallados.map((n) => {
      const b = el('button', { type: 'button', className: 'fila' },
        el('div', {}, el('strong', { textContent: n.nombre }),
          el('small', { textContent: [n.anio_nacimiento, n.club, n.clase].filter(Boolean).join(' · ') })),
        el('span', { className: 'etiqueta', textContent: `${numero.format(n.entradas)} entradas` }));
      b.addEventListener('click', () => abrirPerfil(n.clave));
      return el('li', {}, b);
    }));
  } catch (e) { if (e.estado !== 401) $('pe-estado').textContent = e.message; }
}

const rango = (desde, hasta) => (desde === hasta ? desde : `${desde || '…'} – ${hasta || 'hoy'}`);

function filaClase(c = {}) {
  const campo = (name, type, etiqueta) => {
    const i = el('input', { name, type, value: c[name] ?? '' });
    i.setAttribute('aria-label', etiqueta);
    if (name === 'clase') { i.maxLength = 4; i.placeholder = 'S8'; i.autocomplete = 'off'; }
    else { i.min = '1960-01-01'; i.max = new Date().toISOString().slice(0, 10); }
    return el('td', {}, i);
  };
  const quitar = el('button', { type: 'button', textContent: 'Quitar' });
  const tr = el('tr', {}, campo('clase', 'text', 'Clase'), campo('desde', 'date', 'Desde'), campo('hasta', 'date', 'Hasta'), el('td', {}, quitar));
  quitar.addEventListener('click', () => { tr.remove(); actualizarSinClases(); });
  return tr;
}

const actualizarSinClases = () => { $('pe-sin-clases').hidden = $('pe-clases').children.length > 0; };

async function abrirPerfil(clave) {
  try {
    const p = await api(`perfiles/${enc(clave)}`);
    perfil.actual = p;
    $('pe-nombre').textContent = p.nombre;
    $('pe-detalle').textContent = p.detalle;
    const f = $('pe-form');
    f.elements.nacionalidad.value = p.nacionalidad;
    mensaje(f, '');
    $('pe-clases').replaceChildren(...p.clases.map(filaClase));
    actualizarSinClases();
    $('pe-resultados').textContent = p.deResultados.length
      ? `En sus resultados: ${p.deResultados.map((x) => `${x.clase} (${rango(x.desde, x.hasta)}, ${resultadosTxt(x.n)})`).join(' · ')}.`
      : 'Sus resultados no tienen clase.';
    $('pe-copiar').disabled = !p.deResultados.length;
    $('pe-busqueda').hidden = true;
    $('pe-editor').hidden = false;
    window.scrollTo(0, 0);
    f.elements.nacionalidad.focus();
  } catch (e) { if (e.estado !== 401) $('pe-estado').textContent = e.message; }
}

/** Historial a partir de las clases de sus resultados: la más reciente de cada tipo (S, SB, SM) queda abierta. */
function copiarClases() {
  const filas = perfil.actual.deResultados.map((x) => ({ ...x }));
  const ultima = {};
  for (const x of filas) {
    const tipo = x.clase.match(/^(SB|SM|S)/)?.[1];
    if (tipo && (!ultima[tipo] || x.desde > ultima[tipo].desde)) ultima[tipo] = x;
  }
  for (const x of Object.values(ultima)) x.hasta = '';
  $('pe-clases').replaceChildren(...filas.map(filaClase));
  actualizarSinClases();
  mensaje($('pe-form'), 'Copiado de sus resultados. Revísalo y guarda.', 'ok');
}

/* ---------- importar tiempos (scrapers) ---------- */

const tarjetas = new Map(); // id -> { li, boton, disponible }
let sondeo = null;
const hora = (iso) => new Date(iso).toLocaleTimeString('es-ES');
function duracion(desde, hasta = Date.now()) {
  const s = Math.max(0, Math.round((new Date(hasta) - new Date(desde)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function crearTarjetas(scrapers) {
  $('im-lista').replaceChildren(...scrapers.map((s) => {
    const li = $('t-scraper').content.firstElementChild.cloneNode(true);
    li.querySelector('[data-nombre]').textContent = s.nombre;
    li.querySelector('[data-descripcion]').textContent = s.descripcion;
    const form = li.querySelector('form');
    for (const m of s.modos) form.elements.modo.append(new Option(m.nombre, m.valor));
    if (!s.modos.length) li.querySelectorAll('[data-modo]').forEach((x) => { x.hidden = true; });
    if (!s.disponible) li.querySelector('[data-nota]').textContent = 'Pendiente de adaptar el scraper: todavía no se puede ejecutar desde aquí.';
    const boton = form.querySelector('[data-ejecutar]');
    form.addEventListener('submit', (e) => { e.preventDefault(); lanzar(s, form); });
    tarjetas.set(s.id, { li, boton, disponible: s.disponible });
    return li;
  }));
}

async function lanzar(s, form) {
  const modo = form.elements.modo.value;
  const simular = form.elements.simular.checked;
  if (modo === 'historico' && !window.confirm(`El histórico completo de ${s.nombre} puede tardar bastante (de minutos a más de 10). ¿Ejecutarlo?`)) return;
  const nota = form.querySelector('[data-nota]');
  nota.textContent = '';
  try {
    pintarImportar(await api(`scrapers/${enc(s.id)}/ejecutar`, { metodo: 'POST', cuerpo: { modo, simular } }));
  } catch (e) {
    if (e.estado !== 401) nota.textContent = e.message;
    actualizarImportar();
  }
}

async function actualizarImportar() {
  clearTimeout(sondeo);
  try {
    pintarImportar(await api('scrapers'));
  } catch (e) {
    if (e.estado !== 401) $('im-lista').replaceChildren(el('li', { className: 'nd-error', textContent: e.message }));
  }
}

function pintarImportar({ scrapers, enCurso, ultima }) {
  if (!tarjetas.size) crearTarjetas(scrapers);
  for (const [id, t] of tarjetas) {
    const este = enCurso?.id === id;
    t.boton.disabled = !t.disponible || Boolean(enCurso);
    t.boton.textContent = este ? 'En marcha…' : 'Ejecutar';
    t.li.classList.toggle('en-curso', este);
  }

  const e = enCurso ?? ultima;
  $('im-ejecucion').hidden = !e;
  $('im-detener').hidden = !enCurso || enCurso.deteniendo;
  if (e) {
    $('im-titulo').textContent = `${e.nombre} · ${e.modo}${e.simular ? ' (simulación)' : ''}`;
    const estadoTxt = $('im-estado');
    if (enCurso) {
      estadoTxt.textContent = `${enCurso.deteniendo ? 'Deteniendo…' : 'En marcha'} desde las ${hora(e.inicio)} (${duracion(e.inicio)}).`;
      estadoTxt.className = 'nd-sub';
    } else {
      estadoTxt.textContent = `${e.resultado} ${hora(e.inicio)}–${hora(e.fin)} (${duracion(e.inicio, e.fin)}).`;
      estadoTxt.className = `nd-sub ${e.codigo === 0 ? 'ad-estado-ok' : 'ad-estado-error'}`;
    }
    // Se sigue el final de la salida, salvo que el usuario haya subido para leer.
    const salida = $('im-salida');
    const alFinal = salida.scrollTop + salida.clientHeight >= salida.scrollHeight - 24;
    if (salida.textContent !== e.salida) {
      salida.textContent = e.salida;
      if (alFinal) salida.scrollTop = salida.scrollHeight;
    }
  }

  clearTimeout(sondeo);
  if (enCurso) sondeo = setTimeout(actualizarImportar, 1500);
  else if (estado.competiciones && ultima && ultima.fin !== estado.ultimaVista) {
    // Al terminar, la lista de competiciones puede haber cambiado.
    estado.ultimaVista = ultima.fin;
    api('competiciones').then((c) => { estado.competiciones = c; }).catch(() => {});
  }
}

/* ---------- pestañas ---------- */

function elegirPestana(tab) {
  for (const t of document.querySelectorAll('[role="tab"]')) {
    const activa = t === tab;
    t.setAttribute('aria-selected', String(activa));
    t.tabIndex = activa ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !activa;
  }
  if (tab.id === 'tab-solicitudes') actualizarSolicitudes();
  if (tab.id === 'tab-fusionar' && !fusion.cargado) cargarCandidatos();
  if (tab.id === 'tab-competiciones') cargarCompeticiones();
  tab.focus();
}

/* ---------- arranque ---------- */

function init() {
  $('f-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const boton = f.querySelector('button');
    boton.disabled = true;
    try {
      await api('login', { metodo: 'POST', cuerpo: { usuario: f.elements.usuario.value, password: f.elements.password.value } });
      f.reset();
      $('login-msg').textContent = '';
      await mostrarPanel();
    } catch (err) {
      f.elements.password.value = '';
      $('login-msg').textContent = err.message;
      $('login-msg').className = 'ad-msg error';
    } finally {
      boton.disabled = false;
    }
  });

  $('salir').addEventListener('click', async () => {
    try { await api('logout', { metodo: 'POST', cuerpo: {} }); } catch { /* se sale igualmente */ }
    mostrarLogin('Has cerrado la sesión.');
    $('login-msg').className = 'ad-msg ok';
  });

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => elegirPestana(t));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      elegirPestana(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]);
    });
  });

  $('f-buscar').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(esperaBusqueda); buscarNadadores(); });
  $('q-nadador').addEventListener('input', () => { clearTimeout(esperaBusqueda); esperaBusqueda = setTimeout(buscarNadadores, 250); });
  $('ed-filtro').addEventListener('input', () => pintarEntradas());
  $('so-filtro').addEventListener('change', () => actualizarSolicitudes());

  // Fusionar
  $('fu-tipo').addEventListener('change', () => {
    fusion.origen = fusion.destino = null;
    fusion.hallados = [];
    $('fu-q').value = '';
    $('fu-msg').textContent = '';
    pintarHallados();
    pintarSeleccion();
    $('fu-pares').replaceChildren();
    cargarCandidatos();
  });
  $('fu-mas').addEventListener('click', () => { fusion.visibles += 30; pintarPares(); });
  $('fu-buscar').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(esperaFusion); buscarFusion(); });
  $('fu-q').addEventListener('input', () => { clearTimeout(esperaFusion); esperaFusion = setTimeout(buscarFusion, 250); });
  $('fu-limpiar').addEventListener('click', () => { fusion.origen = fusion.destino = null; pintarHallados(); pintarSeleccion(); });
  $('fu-fusionar').addEventListener('click', async () => {
    const texto = await fusionar(fusion.origen, fusion.destino);
    if (texto) $('fu-msg').textContent = texto;
  });

  // Competiciones
  $('co-filtro').addEventListener('input', () => pintarCompeticiones());
  $('co-sin-piscina').addEventListener('change', () => pintarCompeticiones());
  $('co-cancelar').addEventListener('click', () => { $('co-editor').hidden = true; });
  $('co-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const datos = Object.fromEntries(['nombre', 'fecha', 'sede', 'piscina_m'].map((k) => [k, f.elements[k].value.trim()]));
    enviar(f, async () => {
      await api(`competiciones/${enc(comps.editando.id)}`, { metodo: 'PUT', cuerpo: datos });
      $('co-editor').hidden = true;
      await cargarCompeticiones(`Guardado: ${datos.nombre}.`);
      return null;
    });
  });

  // Perfiles
  $('pe-buscar').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(esperaPerfil); buscarPerfiles(); });
  $('pe-q').addEventListener('input', () => { clearTimeout(esperaPerfil); esperaPerfil = setTimeout(buscarPerfiles, 250); });
  $('pe-volver').addEventListener('click', () => { $('pe-editor').hidden = true; $('pe-busqueda').hidden = false; $('pe-q').focus(); });
  $('pe-anadir').addEventListener('click', () => {
    $('pe-clases').append(filaClase());
    actualizarSinClases();
    $('pe-clases').lastElementChild.querySelector('input').focus();
  });
  $('pe-copiar').addEventListener('click', copiarClases);
  $('pe-form').elements.nacionalidad.addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase(); });
  $('pe-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const clases = [...$('pe-clases').children].map((tr) => Object.fromEntries(
      ['clase', 'desde', 'hasta'].map((k) => [k, tr.querySelector(`[name="${k}"]`).value.trim()])))
      .filter((c) => c.clase || c.desde || c.hasta);
    enviar(f, async () => {
      await api(`perfiles/${enc(perfil.actual.clave)}`, { metodo: 'PUT', cuerpo: { nacionalidad: f.elements.nacionalidad.value.trim(), clases } });
      return 'Perfil guardado. Los resultados no cambian: conservan la clase con la que se nadaron.';
    });
  });
  $('so-volver').addEventListener('click', () => { vistaSolicitudes('lista'); actualizarSolicitudes(); });
  $('im-detener').addEventListener('click', async () => {
    if (!window.confirm('¿Detener el scraper? Se conserva lo que haya guardado hasta ahora.')) return;
    try { pintarImportar(await api('scrapers/detener', { metodo: 'POST', cuerpo: {} })); }
    catch (e) { if (e.estado !== 401) $('im-estado').textContent = e.message; }
  });
  $('ed-volver-busqueda').addEventListener('click', () => { vistaEdicion('busqueda'); buscarNadadores(); $('q-nadador').focus(); });
  $('ed-volver-entradas').addEventListener('click', () => { vistaEdicion('entradas'); pintarEntradas(); });

  api('sesion')
    .then((s) => (s.usuario ? mostrarPanel() : mostrarLogin()))
    .catch(() => mostrarLogin('No se ha podido conectar con el servidor. ¿Está en marcha (npm start)?'));
}

init();
