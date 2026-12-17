/* Nadadores · lógica de la página (frontend/js/pages/nadadores.js)
 *
 * - Carga los resultados de GET /api/results (o de la variable global DATOS, para pruebas),
 *   igual que rankings, y construye en el navegador la lista de nadadores.
 * - El nadador seleccionado va en la URL (?n=<clave>): la ficha se puede enlazar
 *   y el botón "atrás" del navegador vuelve a la búsqueda.
 * - La lógica (agrupar, mejores marcas, clases) está separada del DOM.
 */
(function () {
  'use strict';

  var URL_DATOS = '/api/results';
  var POR_PAGINA = 30;          // nadadores por tanda en la lista
  var N_COMPETICIONES = 3;      // últimas competiciones nacionales en la ficha
  var ORDEN_ESTILO = ['libre', 'espalda', 'braza', 'mariposa', 'estilos'];
  var PREFIJOS_CLASE = ['S', 'SB', 'SM'];
  var NOMBRE_PREFIJO = { S: 'Libre, espalda, mariposa', SB: 'Braza', SM: 'Estilos' };

  /* Competición nacional: los datos no traen ese campo, así que se decide por el nombre.
     Liga Nacional AXA (todas sus jornadas), Campeonatos de España y Opens nacionales.
     Quedan fuera las autonómicas (Lliga Catalana, FEDI CV…) y las internacionales. */
  var NACIONAL = /liga\s+(nacional\s+)?axa|campeonato\s+de\s+espa[ñn]a|cto\.?\s+espa[ñn]a|open\s+nacional/i;

  /* ---------- utilidades ---------- */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function sinTildes(t) {
    return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function formatoTiempo(ms) {
    var cs = Math.round(ms / 10);
    var min = Math.floor(cs / 6000);
    var seg = Math.floor((cs % 6000) / 100);
    var c = cs % 100;
    var ss = (min ? String(seg).padStart(2, '0') : String(seg)) + '.' + String(c).padStart(2, '0');
    return min ? min + ':' + ss : ss;
  }

  function formatoFecha(iso) {
    if (!iso) return 'Sin fecha';
    return new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  var numero = new Intl.NumberFormat('es-ES');

  /* Misma identidad que en rankings: palabras del nombre sin tildes, ordenadas.
     "Berta, COLOMER ROURA" y "COLOMER ROURA, Berta" son la misma persona. */
  function claveNadador(nombre) {
    return sinTildes(nombre).split(/[^a-zñç0-9]+/).filter(Boolean).sort().join(' ');
  }

  function esMayusculas(t) { return t === t.toUpperCase() && t !== t.toLowerCase(); }

  /* "Nombre, APELLIDOS" o "APELLIDOS, Nombre" -> { visible: "Nombre APELLIDOS", orden: "apellidos nombre" } */
  function partesNombre(nombre) {
    var p = String(nombre).split(',').map(function (t) { return t.trim(); });
    if (p.length === 2 && p[0] && p[1]) {
      var ape = esMayusculas(p[0]) && !esMayusculas(p[1]) ? p[0] : p[1];
      var nom = ape === p[0] ? p[1] : p[0];
      return { visible: nom + ' ' + ape, orden: sinTildes(ape + ' ' + nom) };
    }
    // Sin coma ("Berta COLOMER ROURA"): se ordena por las palabras en mayúsculas (apellidos).
    var t = String(nombre).replace(/\s+/g, ' ').trim();
    var pal = t.split(' ');
    var ape = pal.filter(esMayusculas), nom = pal.filter(function (w) { return !esMayusculas(w); });
    return { visible: t, orden: sinTildes(ape.length && nom.length ? ape.concat(nom).join(' ') : t) };
  }

  function claveEvento(nombre) {
    var t = String(nombre).toLowerCase();
    var d = t.match(/(\d+)/);
    var est = ORDEN_ESTILO.length;
    for (var i = 0; i < ORDEN_ESTILO.length; i++) {
      if (t.indexOf(ORDEN_ESTILO[i]) !== -1) { est = i; break; }
    }
    return [est, d ? parseInt(d[1], 10) : 99999, t];
  }

  function comparaEvento(a, b) {
    var ka = claveEvento(a), kb = claveEvento(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || (ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0);
  }

  function prefijoClase(c) {
    var m = c ? c.match(/^(SB|SM|S)\d+$/) : null;
    return m ? m[1] : null;
  }

  function masFrecuente(cuenta) {
    var mejor = null;
    Object.keys(cuenta).forEach(function (k) { if (mejor === null || cuenta[k] > cuenta[mejor]) mejor = k; });
    return mejor;
  }

  /* ---------- datos ---------- */

  /* Convierte el JSON del scraper en filas individuales (sin relevos) y agrupa por nadador. */
  function preparar(datos) {
    var comps = {};
    (datos.competiciones || []).forEach(function (c) { comps[c.id] = c; });

    var nadadores = {};
    (datos.resultados || []).forEach(function (r) {
      if (!r.nombre || /^s[ií]$/i.test(String(r.relevo || ''))) return; // en relevos, "nombre" es el equipo
      // Los tiempos de WPS y MyParaSwim (los que llevan `fuente`) no tienen competición en la lista:
      // `competicion` es el nombre o el lugar, y la piscina va en el propio resultado.
      var comp = comps[r.competicion] || (r.fuente ? { nombre: r.competicion, sede: r.sede || r.competicion } : {});
      var fecha = r.fecha_prueba || comp.fecha || '';
      var piscina = parseInt(comp.piscina_m || r.piscina_m, 10);
      var ms = Number(r.tiempo_ms);
      var fila = {
        prueba: r.distancia && r.estilo ? r.distancia + ' m ' + String(r.estilo).toLowerCase() : (r.prueba || 'Prueba no indicada'),
        clase: r.clase ? String(r.clase).toUpperCase().replace(/\s+/g, '') : '',
        ms: String(r.estado || 'OK').toUpperCase() === 'OK' && isFinite(ms) && ms > 0 ? ms : null,
        estado: r.estado || '',
        fecha: fecha,
        anio: (fecha.match(/^\d{4}/) || [''])[0],
        piscina: piscina === 25 || piscina === 50 ? piscina : null,
        compId: comp.id || r.competicion + '|' + fecha.slice(0, 7), // WPS: lugar + mes
        competicion: comp.nombre || '',
        sede: comp.sede || '',
        compFecha: comp.fecha || fecha
      };

      var id = claveNadador(r.nombre);
      var n = nadadores[id] || (nadadores[id] = {
        id: id, nombres: {}, sexos: {}, nacimientos: {}, club: '', fechaClub: '', filas: []
      });
      var partes = partesNombre(r.nombre);
      n.nombres[partes.visible] = (n.nombres[partes.visible] || 0) + 1;
      n.orden = n.orden || partes.orden;
      if (r.sexo) n.sexos[r.sexo] = true;
      if (r.anio_nacimiento) n.nacimientos[String(r.anio_nacimiento).slice(-2)] = (n.nacimientos[String(r.anio_nacimiento).slice(-2)] || 0) + 1;
      if (fecha >= n.fechaClub && r.club) { n.fechaClub = fecha; n.club = r.club; }
      n.filas.push(fila);
    });

    var perfiles = datos.perfiles || {};
    var tildes = function (t) { return (t.normalize('NFD').match(/[̀-ͯ]/g) || []).length; };
    return Object.keys(nadadores).map(function (k) {
      var n = nadadores[k];
      // Nombre a mostrar: el más repetido; a igualdad, el que lleva tildes.
      n.nombre = Object.keys(n.nombres).sort(function (a, b) {
        return n.nombres[b] - n.nombres[a] || tildes(b) - tildes(a) || (a < b ? -1 : 1);
      })[0];
      var sexos = Object.keys(n.sexos);
      n.sexo = sexos.length === 1 ? sexos[0] : null; // si hay contradicción, no se adivina
      n.nacimiento = masFrecuente(n.nacimientos);
      n.busqueda = sinTildes(n.nombre);
      var perfil = perfiles[n.id] || {};
      n.clases = perfil.clases && perfil.clases.length ? clasesDePerfil(perfil.clases) : clasesDeportivas(n.filas);
      n.nacionalidad = perfil.nacionalidad || '';
      delete n.nombres; delete n.sexos; delete n.nacimientos; delete n.fechaClub;
      return n;
    }).sort(function (a, b) { return a.orden.localeCompare(b.orden, 'es'); });
  }

  /* Historial de clases del perfil (panel de administración): manda sobre lo deducido de los resultados.
     Clase actual por tipo: la abierta (sin "hasta") más reciente; si todas están cerradas, la última.
     Los resultados no cambian: cada uno conserva la clase con la que se nadó. */
  function clasesDePerfil(lista) {
    var res = { anteriores: [] };
    PREFIJOS_CLASE.forEach(function (p) {
      var filas = lista.filter(function (c) { return prefijoClase(c.clase) === p; });
      var orden = function (c) { return (c.hasta ? '0' : '1') + (c.desde || '') + (c.hasta || ''); };
      filas.sort(function (a, b) { return orden(b).localeCompare(orden(a)); });
      res[p] = filas.length ? filas[0].clase : null;
      filas.slice(1).forEach(function (c) {
        var anios = [c.desde, c.hasta].filter(Boolean).map(function (f) { return f.slice(0, 4); });
        res.anteriores.push(c.clase + (anios.length ? ' (' + anios.filter(function (a, i) { return anios.indexOf(a) === i; }).join('–') + ')' : ''));
      });
    });
    return res;
  }

  /* Clase actual por tipo (S, SB, SM): la de su resultado más reciente.
     Si antes tuvo otra, se guarda en "anteriores". */
  function clasesDeportivas(filas) {
    var actual = {}, vistas = {};
    filas.forEach(function (f) {
      var p = prefijoClase(f.clase);
      if (!p) return;
      vistas[f.clase] = true;
      if (!actual[p] || f.fecha > actual[p].fecha) actual[p] = { clase: f.clase, fecha: f.fecha };
    });
    var res = { anteriores: [] };
    PREFIJOS_CLASE.forEach(function (p) { res[p] = actual[p] ? actual[p].clase : null; });
    Object.keys(vistas).forEach(function (c) {
      if (res[prefijoClase(c)] !== c) res.anteriores.push(c);
    });
    res.anteriores.sort();
    return res;
  }

  /* Últimas N competiciones nacionales en las que ha participado. */
  function ultimasNacionales(n, cuantas) {
    var porComp = {};
    n.filas.forEach(function (f) {
      if (!NACIONAL.test(f.competicion) || porComp[f.compId]) return;
      porComp[f.compId] = { nombre: f.competicion, sede: f.sede, fecha: f.compFecha, piscina: f.piscina };
    });
    return Object.keys(porComp).map(function (k) { return porComp[k]; })
      .sort(function (a, b) { return b.fecha.localeCompare(a.fecha); })
      .slice(0, cuantas);
  }

  /* Mejor tiempo por prueba y piscina (solo resultados OK). anio vacío = todos los años. */
  function mejoresMarcas(n, anio) {
    var mejores = {};
    n.filas.forEach(function (f) {
      if (f.ms == null || (anio && f.anio !== anio)) return;
      var k = f.piscina + '|' + f.prueba;
      if (!mejores[k] || f.ms < mejores[k].ms) mejores[k] = f;
    });
    var porPiscina = {};
    Object.keys(mejores).forEach(function (k) {
      var f = mejores[k];
      (porPiscina[f.piscina] = porPiscina[f.piscina] || []).push(f);
    });
    return [50, 25, null].filter(function (p) { return porPiscina[p]; }).map(function (p) {
      return {
        piscina: p,
        filas: porPiscina[p].sort(function (a, b) { return comparaEvento(a.prueba, b.prueba); })
      };
    });
  }

  function aniosConMarca(n) {
    var a = {};
    n.filas.forEach(function (f) { if (f.ms != null && f.anio) a[f.anio] = true; });
    return Object.keys(a).sort().reverse();
  }

  function buscar(lista, q) {
    var palabras = sinTildes(q).split(/[\s,]+/).filter(Boolean);
    if (!palabras.length) return lista;
    return lista.filter(function (n) {
      return palabras.every(function (p) { return n.busqueda.indexOf(p) !== -1; });
    });
  }

  /* ---------- vista: búsqueda ---------- */

  var estado = { nadadores: [], porId: {}, visibles: POR_PAGINA, actual: null };

  function textoClases(n) {
    return PREFIJOS_CLASE.map(function (p) { return n.clases[p]; }).filter(Boolean).join(' · ');
  }

  function pintaLista() {
    var q = $('q').value.trim();
    var hallados = buscar(estado.nadadores, q);
    var mostrados = hallados.slice(0, estado.visibles);

    $('nd-lista').innerHTML = mostrados.map(function (n) {
      var detalle = [n.club, numero.format(n.filas.length) + ' resultados'].filter(Boolean).join(' · ');
      return '<li><a class="fila" href="?n=' + encodeURIComponent(n.id) + '" data-id="' + esc(n.id) + '">' +
        '<div><strong>' + esc(n.nombre) + '</strong><small>' + esc(detalle) + '</small></div>' +
        '<span class="etiqueta">' + esc(textoClases(n)) + '</span></a></li>';
    }).join('');

    $('nd-estado').textContent = !estado.nadadores.length ? ''
      : !hallados.length ? 'No hay nadadores con ese nombre.'
      : q ? numero.format(hallados.length) + (hallados.length === 1 ? ' nadador encontrado.' : ' nadadores encontrados.')
      : '';

    var resto = hallados.length - mostrados.length;
    $('nd-mas').hidden = resto <= 0;
    $('nd-mas').textContent = 'Mostrar más (' + numero.format(resto) + ' restantes)';
  }

  /* ---------- vista: ficha ---------- */

  function pintaFicha(n) {
    $('nd-nombre').textContent = n.nombre;
    var comps = {};
    n.filas.forEach(function (f) { comps[f.compId] = true; });
    var nacimiento = n.nacimiento
      ? 'Nacido/a en ' + (Number(n.nacimiento) > new Date().getFullYear() % 100 ? '19' : '20') + n.nacimiento : '';
    $('nd-datos').textContent = [
      n.club,
      n.sexo === 'M' ? 'Masculino' : n.sexo === 'F' ? 'Femenino' : '',
      nacimiento,
      n.nacionalidad ? 'Nacionalidad: ' + (n.nacionalidad === 'ESP' ? 'España' : n.nacionalidad) : '',
      numero.format(Object.keys(comps).length) + ' competiciones'
    ].filter(Boolean).join(' · ');

    pintaCompeticiones(n);
    pintaClases(n);

    // "¿No ves tu tiempo?": el formulario se abre con los datos de este nadador.
    var sol = $('nd-solicitar');
    if (sol) {
      sol.dataset.nombre = n.nombre;
      sol.dataset.sexo = n.sexo || '';
      sol.dataset.anio = n.nacimiento ? (Number(n.nacimiento) > new Date().getFullYear() % 100 ? '19' : '20') + n.nacimiento : '';
      sol.dataset.clase = n.clases.S || n.clases.SB || n.clases.SM || '';
      sol.dataset.club = n.club || '';
    }

    var sel = $('f-anio');
    while (sel.options.length > 1) sel.remove(1); // se conserva "Todos los años"
    aniosConMarca(n).forEach(function (a) {
      var o = document.createElement('option');
      o.value = a; o.textContent = a;
      sel.appendChild(o);
    });
    sel.value = ''; // por defecto: todos los años
    pintaMarcas();
  }

  function pintaCompeticiones(n) {
    var lista = ultimasNacionales(n, N_COMPETICIONES);
    if (!lista.length) {
      $('nd-comps').innerHTML = '<p class="nd-vacio">No tiene resultados en competiciones nacionales.</p>';
      return;
    }
    $('nd-comps').innerHTML = '<ul class="lista">' + lista.map(function (c) {
      var detalle = [c.sede, c.piscina ? 'Piscina ' + c.piscina + ' m' : ''].filter(Boolean).join(' · ');
      return '<li class="fila"><div><strong>' + esc(c.nombre) + '</strong><small>' + esc(detalle) + '</small></div>' +
        '<span class="etiqueta">' + esc(formatoFecha(c.fecha)) + '</span></li>';
    }).join('') + '</ul>';
  }

  function pintaClases(n) {
    var html = PREFIJOS_CLASE.map(function (p) {
      var c = n.clases[p];
      return '<div title="' + esc(NOMBRE_PREFIJO[p]) + '"><dt>' + p + '</dt>' +
        '<dd' + (c ? '' : ' class="nd-sin"') + '>' + esc(c || '–') + '</dd></div>';
    }).join('');
    if (n.clases.anteriores.length) {
      html += '<div class="nd-antes"><dt class="oculto">Clases anteriores</dt><dd>Antes: ' +
        esc(n.clases.anteriores.join(', ')) + '</dd></div>';
    }
    $('nd-clases').innerHTML = html;
  }

  function pintaMarcas() {
    var n = estado.actual;
    var grupos = mejoresMarcas(n, $('f-anio').value);
    if (!grupos.length) {
      $('nd-marcas').innerHTML = '<p class="nd-vacio">No hay tiempos válidos para este periodo.</p>';
      return;
    }
    $('nd-marcas').innerHTML = grupos.map(function (g) {
      var filas = g.filas.map(function (f) {
        return '<tr><td>' + esc(f.prueba) + '</td>' +
          '<td class="nd-tiempo">' + formatoTiempo(f.ms) + '</td>' +
          '<td class="nd-sec">' + esc(f.competicion) + '</td>' +
          '<td class="nd-sec">' + esc(f.fecha) + '</td></tr>';
      }).join('');
      return '<div class="nd-piscina"><h3>' + (g.piscina ? 'Piscina ' + g.piscina + ' m' : 'Piscina no indicada') + '</h3>' +
        '<div class="nd-tabla-wrap"><table class="nd-tabla"><thead><tr>' +
        '<th>Prueba</th><th>Tiempo</th><th>Competición</th><th>Fecha</th>' +
        '</tr></thead><tbody>' + filas + '</tbody></table></div></div>';
    }).join('');
  }

  /* ---------- navegación ---------- */

  /* Muestra la ficha o la búsqueda según ?n= de la URL. */
  function muestraSegunUrl() {
    var id = new URLSearchParams(location.search).get('n');
    var n = id ? estado.porId[id] : null;
    estado.actual = n;
    $('nd-busqueda').hidden = !!n;
    $('nd-ficha').hidden = !n;
    document.title = (n ? n.nombre : 'Nadadores') + ' · Spanish Paraswimming';
    if (n) pintaFicha(n);
    window.scrollTo(0, 0);
  }

  function abre(id) {
    history.pushState(null, '', id ? '?n=' + encodeURIComponent(id) : location.pathname);
    muestraSegunUrl();
  }

  function cargaDatos() {
    if (window.DATOS) return Promise.resolve(window.DATOS);
    return fetch(URL_DATOS).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function init() {
    var espera;
    $('q').addEventListener('input', function () {
      clearTimeout(espera);
      espera = setTimeout(function () { estado.visibles = POR_PAGINA; pintaLista(); }, 150);
    });
    $('nd-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var hallados = buscar(estado.nadadores, $('q').value.trim());
      if (hallados.length === 1) abre(hallados[0].id); // Intro con un único resultado abre su ficha
    });
    $('nd-mas').addEventListener('click', function () { estado.visibles += POR_PAGINA; pintaLista(); });
    $('nd-lista').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-id]');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // nueva pestaña: comportamiento normal
      e.preventDefault();
      abre(a.getAttribute('data-id'));
    });
    $('nd-volver').addEventListener('click', function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      abre(null);
    });
    $('f-anio').addEventListener('change', pintaMarcas);
    window.addEventListener('popstate', muestraSegunUrl);

    cargaDatos().then(function (datos) {
      estado.nadadores = preparar(datos);
      estado.nadadores.forEach(function (n) { estado.porId[n.id] = n; });
      $('nd-resumen').textContent = estado.nadadores.length
        ? numero.format(estado.nadadores.length) + ' nadadores en la base de datos.'
        : 'Todavía no hay datos. Ejecuta el scraper o copia tiempos.json en la carpeta datos.';
      pintaLista();
      muestraSegunUrl();
    }).catch(function () {
      $('nd-resumen').textContent = '';
      $('nd-lista').innerHTML = '<li class="nd-error">No se han podido cargar los datos. ' +
        'Comprueba que el servidor está en marcha (<code>npm start</code>).</li>';
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
  if (typeof module !== 'undefined') {
    module.exports = { preparar: preparar, ultimasNacionales: ultimasNacionales, mejoresMarcas: mejoresMarcas,
      buscar: buscar, formatoTiempo: formatoTiempo, NACIONAL: NACIONAL };
  }
})();
