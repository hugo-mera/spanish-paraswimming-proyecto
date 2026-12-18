/* Rankings · lógica de la página (frontend/js/pages/rankings.js)
 *
 * - Carga los resultados de GET /api/results.json (o de la variable global DATOS, para pruebas).
 * - Todo el mapeo de nombres de campo del JSON está en `normalizar()`: si el
 *   scraper usa otros nombres, solo hay que tocar los alias de ese bloque.
 * - La lógica (filtrado, agrupación, orden) está separada del DOM: si más adelante
 *   el ranking se calcula en el servidor, solo cambia `cargaDatos()`.
 */
(function () {
  'use strict';

  var POR_PAGINA = 25;
  var URL_DATOS = '/api/results.json';
  // Prueba seleccionada al abrir la página (y al pulsar "Limpiar"), para no
  // pintar cientos de grupos. Si no hay tiempos de esa prueba, se muestran todas.
  var PRUEBA_DEFECTO = '50 m libre';
  var MMP_DEGFECTO = true; // mostrar solo mejor marca personal por nadador, prueba, clase y sexo
  var ORDEN_ESTILO = ['libre', 'espalda', 'braza', 'pecho', 'mariposa', 'estilos'];
  var ORDEN_PREFIJO = { S: 0, SB: 1, SM: 2 };
  // Clases elegibles según el estilo: S (libre, espalda, mariposa), SB (braza), SM (estilos).
  var PREFIJO_ESTILO = { libre: 'S', espalda: 'S', mariposa: 'S', braza: 'SB', estilos: 'SM' };
  // Solo cuentan para el ranking los resultados con estado OK (el scraper emite
  // OK, WDR, DSQ, EXH, NP, BAJA; solo OK lleva tiempo_ms).
  var ESTADO_VALIDO = 'OK';
  var VALORES_SI = /^(s[ií]|yes|true|1)$/i;

  /* ---------- utilidades ---------- */

  function pick(obj, nombres) {
    for (var i = 0; i < nombres.length; i++) {
      var v = obj[nombres[i]];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function parseTiempo(t) {
    if (t == null) return null;
    var m = String(t).trim().match(/^(?:(\d+):)?(\d{1,2})[.,](\d{1,3})$/);
    if (!m) return null;
    var min = m[1] ? parseInt(m[1], 10) : 0;
    var dec = (m[3] + '00').slice(0, 3); // décimas/centésimas/milésimas -> ms
    return min * 60000 + parseInt(m[2], 10) * 1000 + parseInt(dec, 10);
  }

  function formatoTiempo(ms) {
    var cs = Math.round(ms / 10);
    var min = Math.floor(cs / 6000);
    var seg = Math.floor((cs % 6000) / 100);
    var c = cs % 100;
    var ss = (min ? String(seg).padStart(2, '0') : String(seg)) + '.' + String(c).padStart(2, '0');
    return min ? min + ':' + ss : ss;
  }

  function normalizaSexo(s) {
    if (s == null) return null;
    var t = String(s).trim().toLowerCase();
    if (/^(f|w|fem|mujer|female|women)/.test(t)) return 'F';
    if (/^(m|h|masc|hombre|male|men)/.test(t)) return 'M';
    return null;
  }

  function normalizaClase(c) {
    if (c == null) return null;
    var t = String(c).trim().toUpperCase().replace(/\s+/g, '');
    return t || null;
  }

  function claveClase(c) {
    if (!c) return [99, 999, ''];
    var m = c.match(/^([A-Z]+?)(\d+)$/);
    if (!m) return [98, 0, c];
    var pref = ORDEN_PREFIJO[m[1]];
    return [pref === undefined ? 50 : pref, parseInt(m[2], 10), c];
  }

  function prefijoClase(c) {
    var m = c ? c.match(/^[A-Z]+/) : null;
    return m ? m[0] : null;
  }

  /* Prefijo de clase que corresponde a una prueba ("100 m braza" -> "SB"); null si no se sabe. */
  function prefijoPrueba(prueba) {
    var t = String(prueba || '').toLowerCase();
    for (var est in PREFIJO_ESTILO) {
      if (t.indexOf(est) !== -1) return PREFIJO_ESTILO[est];
    }
    return null;
  }

  /* Clases que tiene sentido ofrecer para la prueba elegida (todas si no hay prueba). */
  function clasesElegibles(clases, prueba) {
    var pref = prefijoPrueba(prueba);
    return pref ? clases.filter(function (c) { return prefijoClase(c) === pref; }) : clases.slice();
  }

  function comparaClase(a, b) {
    var ka = claveClase(a), kb = claveClase(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || (ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0);
  }

  function claveEvento(nombre) {
    var t = String(nombre).toLowerCase();
    var d = t.match(/(\d+)/);
    var dist = d ? parseInt(d[1], 10) : 99999;
    var est = 99;
    for (var i = 0; i < ORDEN_ESTILO.length; i++) {
      if (t.indexOf(ORDEN_ESTILO[i]) !== -1) { est = i; break; }
    }
    // Primero el estilo (libre, espalda, braza, mariposa, estilos) y dentro de él la distancia.
    // Las que no tienen estilo reconocido (p. ej. pruebas motrices) van al final.
    return [est, dist, t];
  }

  function comparaEvento(a, b) {
    var ka = claveEvento(a), kb = claveEvento(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || (ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0);
  }

  /* ---------- identidad del nadador ----------
   * Los PDF escriben el mismo nombre de varias formas: "Berta, COLOMER ROURA",
   * "Berta COLOMER ROURA", "COLOMER ROURA, Berta", con o sin tildes. El club
   * tampoco sirve (un nadador compite por su club, su federación u otro equipo).
   * Clave = palabras del nombre sin tildes, en minúsculas y ordenadas. */

  function claveNadador(nombre) {
    return String(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .split(/[^a-zñç0-9]+/).filter(Boolean).sort().join(' ');
  }

  function esMayusculas(t) { return t === t.toUpperCase() && t !== t.toLowerCase(); }

  /* "Nombre, APELLIDOS" o "APELLIDOS, Nombre" -> "Nombre APELLIDOS". */
  function nombreVisible(nombre) {
    var partes = String(nombre).split(',').map(function (t) { return t.trim(); });
    if (partes.length === 2 && partes[0] && partes[1]) {
      return esMayusculas(partes[0]) && !esMayusculas(partes[1])
        ? partes[1] + ' ' + partes[0] : partes[0] + ' ' + partes[1];
    }
    return String(nombre).replace(/\s+/g, ' ').trim();
  }

  /* Para cada nadador: un único nombre para mostrar (el más repetido; a igualdad,
     el que lleva tildes) y el sexo, que algunos PDF no indican. */
  function unificaNadadores(filas) {
    var info = {};
    filas.forEach(function (x) {
      var n = info[x.id] || (info[x.id] = { nombres: {}, sexos: {} });
      n.nombres[x.nadador] = (n.nombres[x.nadador] || 0) + 1;
      if (x.sexo) n.sexos[x.sexo] = true;
    });
    var tildes = function (t) { return (t.normalize('NFD').match(/[\u0300-\u036f]/g) || []).length; };
    Object.keys(info).forEach(function (k) {
      var n = info[k];
      n.nombre = Object.keys(n.nombres).sort(function (a, b) {
        return n.nombres[b] - n.nombres[a] || tildes(b) - tildes(a) || (a < b ? -1 : 1);
      })[0];
      var sexos = Object.keys(n.sexos);
      n.sexo = sexos.length === 1 ? sexos[0] : null; // si hay contradicción, no se adivina
    });
    filas.forEach(function (x) {
      x.nadador = info[x.id].nombre;
      if (!x.sexo) x.sexo = info[x.id].sexo;
    });
    return filas;
  }

  /* ---------- normalización del JSON del scraper ---------- */

  function extraeLista(datos) {
    if (Array.isArray(datos)) return { resultados: datos, competiciones: [] };
    return {
      resultados: datos.resultados || datos.results || [],
      competiciones: datos.competiciones || datos.competitions || []
    };
  }

  function indexaCompeticiones(lista) {
    var idx = {};
    (Array.isArray(lista) ? lista : Object.keys(lista).map(function (k) { return lista[k]; }))
      .forEach(function (c) {
        ['id', 'competicion_id', 'nombre', 'name', 'url'].forEach(function (k) {
          if (c[k] != null) idx[String(c[k])] = c;
        });
      });
    return idx;
  }

  function normalizar(datos) {
    var base = extraeLista(datos);
    var comps = indexaCompeticiones(base.competiciones);
    var salida = [];

    base.resultados.forEach(function (r) {
      var ms = pick(r, ['tiempo_ms', 'time_ms', 'ms']);
      var original = pick(r, ['tiempo', 'tiempo_original', 'time_original', 'time']);
      ms = ms != null ? Number(ms) : parseTiempo(original);
      var estado = pick(r, ['estado', 'status']);
      if (!isFinite(ms) || ms <= 0) return;                    // sin marca numérica
      if (estado && String(estado).toUpperCase() !== ESTADO_VALIDO) return; // DSQ, WDR, EXH, NP, BAJA...
      var relevo = pick(r, ['relevo']);
      if (relevo && VALORES_SI.test(String(relevo))) return;   // los relevos no entran en rankings individuales

      var compRef = pick(r, ['competicion_id', 'competicion', 'competition_id', 'competition']);
      var comp = compRef != null ? comps[String(compRef)] : null;
      var compNombre = comp ? pick(comp, ['nombre', 'name']) :
        (typeof compRef === 'string' ? compRef : null);
      var fecha = pick(r, ['fecha', 'date', 'fecha_prueba']) ||
        (comp && pick(comp, ['fecha_inicio', 'fecha', 'start_date', 'date']));
      var anioM = fecha ? String(fecha).match(/(\d{4})/) : null;

      // `prueba` del scraper trae ruido ("Prueba 1 Masc., 400m Libre, Open"),
      // así que la prueba se construye con distancia + estilo.
      var dist = pick(r, ['distancia', 'distance']);
      var est = pick(r, ['estilo', 'stroke']);
      var prueba = dist && est ? dist + ' m ' + String(est).toLowerCase()
        : pick(r, ['prueba', 'evento', 'event']);
      // La piscina viene en la competición (`piscina_m`, vacío si no se detectó); los tiempos
      // de los rankings WPS no tienen competición y la llevan en el propio resultado.
      var piscina = pick(r, ['piscina_m', 'piscina', 'pool', 'pool_length', 'longitud_piscina']);
      if (piscina == null && comp) piscina = pick(comp, ['piscina_m', 'piscina', 'pool_length']);
      piscina = piscina != null ? parseInt(String(piscina), 10) : null;

      var nombre = pick(r, ['nadador', 'swimmer', 'nombre']);
      if (!nombre) return;
      salida.push({
        id: claveNadador(nombre),
        nadador: nombreVisible(nombre),
        club: pick(r, ['club']) || '',
        prueba: prueba ? String(prueba).trim() : null,
        piscina: piscina === 25 || piscina === 50 ? piscina : null,
        clase: normalizaClase(pick(r, ['clase', 'class', 'clase_deportiva'])),
        sexo: normalizaSexo(pick(r, ['sexo', 'sex', 'genero'])),
        ms: ms,
        anio: anioM ? anioM[1] : null,
        fecha: fecha ? String(fecha) : '',
        competicion: compNombre ? String(compNombre) : '',
        ronda: pick(r, ['ronda', 'round']) || ''
      });
    });
    return unificaNadadores(salida);
  }

  /* ---------- lógica de ranking ---------- */

  function opcionesFiltros(filas) {
    var anios = {}, pruebas = {}, clases = {};
    filas.forEach(function (f) {
      if (f.anio) anios[f.anio] = true;
      if (f.prueba) pruebas[f.prueba] = true;
      if (f.clase) clases[f.clase] = true;
    });
    return {
      anios: Object.keys(anios).sort().reverse(),
      pruebas: Object.keys(pruebas).sort(comparaEvento),
      clases: Object.keys(clases).sort(comparaClase)
    };
  }

  function filtrar(filas, f) {
    return filas.filter(function (x) {
      return (!f.anio || x.anio === f.anio) &&
        (!f.prueba || x.prueba === f.prueba) &&
        (!f.sexo || x.sexo === f.sexo) &&
        (!f.clase || x.clase === f.clase) &&
        (!f.piscina || String(x.piscina) === f.piscina) &&
        // Nacionalidad del perfil del nadador (panel de administración). Sin indicar = española.
        (!f.nacionalidad || (f.nacionalidad === 'ext' ? Boolean(x.nac && x.nac !== 'ESP') : (!x.nac || x.nac === 'ESP')));
    });
  }

  function mejorPorNadador(filas) {
    var mejores = {};
    filas.forEach(function (x) {
      var k = [x.id, x.prueba, x.piscina, x.clase, x.sexo].join('|'); // sin club
      if (!mejores[k] || x.ms < mejores[k].ms) mejores[k] = x;
    });
    return Object.keys(mejores).map(function (k) { return mejores[k]; });
  }

  /* Divide por prueba, clase y/o sexo cuando el filtro correspondiente está vacío.
     Ej.: "50 m libre · S1 · Masculino", "50 m libre · S2 · Masculino"... */
  function agrupar(filas, f) {
    var grupos = {};
    filas.forEach(function (x) {
      var k = (f.prueba ? '' : (x.prueba || '~')) + '|' +
        (f.clase ? '' : (x.clase || '~')) + '|' +
        (f.sexo ? '' : (x.sexo || '~'));
      if (!grupos[k]) {
        grupos[k] = {
          clave: k,
          // Con filtro, todas las filas comparten el valor: el título lo muestra igual.
          prueba: x.prueba,
          clase: x.clase,
          sexo: x.sexo,
          filas: []
        };
      }
      grupos[k].filas.push(x);
    });

    var lista = Object.keys(grupos).map(function (k) { return grupos[k]; });
    lista.forEach(function (g) {
      g.filas.sort(function (a, b) { return a.ms - b.ms; });
      var pos = 0, prev = null;
      g.filas.forEach(function (x, i) {
        if (x.ms !== prev) { pos = i + 1; prev = x.ms; }
        x.pos = pos; // empates con la misma posición
      });
    });
    var ordenSexo = { M: 0, F: 1 };
    lista.sort(function (a, b) {
      if (a.prueba !== b.prueba) {
        if (!a.prueba) return 1;
        if (!b.prueba) return -1;
        var p = comparaEvento(a.prueba, b.prueba);
        if (p) return p;
      }
      var c = comparaClase(a.clase, b.clase);
      if (c) return c;
      return (ordenSexo[a.sexo] === undefined ? 2 : ordenSexo[a.sexo]) -
        (ordenSexo[b.sexo] === undefined ? 2 : ordenSexo[b.sexo]);
    });
    return lista;
  }

  /* Siempre completo ("50 m libre · S1 · Masculino"), haya o no filtros. */
  function tituloGrupo(g) {
    return [
      g.prueba || 'Prueba no indicada',
      g.clase || 'Sin clase',
      g.sexo === 'M' ? 'Masculino' : g.sexo === 'F' ? 'Femenino' : 'Sexo no indicado'
    ].join(' · ');
  }

  function calcular(filas, f) {
    var sel = filtrar(filas, f);
    if (f.mejor) sel = mejorPorNadador(sel);
    return { total: sel.length, grupos: agrupar(sel, f) };
  }

  /* ---------- vista ---------- */

  var estado = { filas: [], clases: [], expandidos: {} };

  function $(id) { return document.getElementById(id); }

  function filtrosActuales() {
    return {
      anio: $('f-anio').value,
      prueba: $('f-prueba').value,
      sexo: $('f-sexo').value,
      clase: $('f-clase').value,
      piscina: $('f-piscina').value,
      nacionalidad: $('f-nacionalidad').value,
      mejor: $('f-mejor').checked
    };
  }

  function rellenaSelect(sel, valores) {
    valores.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v;
      sel.appendChild(o);
    });
  }

  function htmlGrupo(g, f) {
    var visibles = estado.expandidos[g.clave] || POR_PAGINA;

    var cab = '<th class="rk-pos">#</th><th>Nadador</th><th>Tiempo</th><th>Club</th>' +
      '<th>Competición</th><th>Fecha</th>';

    var cuerpo = g.filas.slice(0, visibles).map(function (x) {
      return '<tr><td class="rk-pos">' + x.pos + '</td>' +
        '<td>' + esc(x.nadador) + '</td>' +
        '<td class="rk-tiempo">' + formatoTiempo(x.ms) + '</td>' +
        '<td class="rk-sec">' + esc(x.club) + '</td>' +
        '<td class="rk-sec">' + esc(x.competicion) + '</td>' +
        '<td class="rk-sec">' + esc(x.fecha) + '</td></tr>';
    }).join('');

    var mas = g.filas.length > visibles
      ? '<button type="button" class="rk-mas" data-clave="' + esc(g.clave) + '">Mostrar más (' +
        (g.filas.length - visibles) + ' restantes)</button>'
      : '';

    return '<section class="rk-grupo"><h2 class="rk-grupo-titulo">' + esc(tituloGrupo(g)) +
      ' <small>' + g.filas.length + ' tiempos</small></h2>' +
      '<div class="rk-tabla-wrap"><table class="rk-tabla"><thead><tr>' + cab + '</tr></thead><tbody>' +
      cuerpo + '</tbody></table></div>' + mas + '</section>';
  }

  function pinta() {
    var f = filtrosActuales();
    var r = calcular(estado.filas, f);
    var cont = $('rk-resultados');
    if (!r.total) {
      cont.innerHTML = '<div class="rk-vacio">No hay tiempos que coincidan con los filtros seleccionados.</div>';
      return;
    }
    cont.innerHTML = r.grupos.map(function (g) { return htmlGrupo(g, f); }).join('');
  }

  /* Rehace el selector de clase según la prueba. Si la clase elegida deja de
     ser válida (p. ej. S6 al pasar a braza), vuelve a "Todas". */
  function actualizaClases() {
    var sel = $('f-clase');
    var actual = sel.value;
    var validas = clasesElegibles(estado.clases, $('f-prueba').value);
    while (sel.options.length > 1) sel.remove(1); // se conserva "Todas"
    rellenaSelect(sel, validas);
    sel.value = validas.indexOf(actual) !== -1 ? actual : '';
  }

  function cambiaFiltro() {
    actualizaClases();
    estado.expandidos = {};
    pinta();
  }

  function cargaDatos() {
    if (window.DATOS) return Promise.resolve(expandeResultados(window.DATOS));
    return fetch(URL_DATOS).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(expandeResultados); // formato compacto: js/datos-compactos.js
  }

  function init() {
    ['f-anio', 'f-prueba', 'f-sexo', 'f-clase', 'f-piscina', 'f-nacionalidad', 'f-mejor'].forEach(function (id) {
      $(id).addEventListener('change', cambiaFiltro);
    });
    $('f-mejor').checked = MMP_DEGFECTO;
    $('f-reset').addEventListener('click', function () {
      $('rk-filtros').reset();
      $('f-mejor').checked = MMP_DEGFECTO;
      cambiaFiltro();
    });
    $('rk-resultados').addEventListener('click', function (e) {
      var b = e.target.closest('.rk-mas');
      if (!b) return;
      var k = b.getAttribute('data-clave');
      estado.expandidos[k] = (estado.expandidos[k] || POR_PAGINA) + POR_PAGINA;
      pinta();
    });

    cargaDatos().then(function (datos) {
      estado.filas = normalizar(datos);
      var perfiles = (datos && datos.perfiles) || {};
      estado.filas.forEach(function (x) { x.nac = (perfiles[x.id] && perfiles[x.id].nacionalidad) || ''; });
      var op = opcionesFiltros(estado.filas);
      rellenaSelect($('f-anio'), op.anios);
      rellenaSelect($('f-prueba'), op.pruebas);
      if (op.pruebas.indexOf(PRUEBA_DEFECTO) !== -1) {
        var opcion = $('f-prueba').querySelector('option[value="' + PRUEBA_DEFECTO + '"]');
        opcion.selected = opcion.defaultSelected = true; // defaultSelected: el reset vuelve aquí
      }
      estado.clases = op.clases;
      $('rk-resumen').textContent = estado.filas.length
        ? new Intl.NumberFormat('es-ES').format(estado.filas.length) + ' tiempos válidos en la base de datos.'
        : 'Todavía no hay datos. Ejecuta un scraper para crear los datos (carpeta datos).';
      cambiaFiltro(); // rellena las clases según la prueba por defecto y pinta
    }).catch(function () {
      $('rk-resumen').textContent = '';
      $('rk-resultados').innerHTML = '<div class="rk-error">No se han podido cargar los datos. ' +
        'Comprueba que el servidor está en marcha (<code>npm start</code>).</div>';
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
  if (typeof module !== 'undefined') {
    module.exports = { normalizar: normalizar, calcular: calcular, opcionesFiltros: opcionesFiltros,
      formatoTiempo: formatoTiempo, tituloGrupo: tituloGrupo, clasesElegibles: clasesElegibles };
  }
})();
