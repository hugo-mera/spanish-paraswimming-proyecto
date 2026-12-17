/* Competiciones · lógica de la página (frontend/js/pages/competiciones.js)
 *
 * - Lista: GET /api/competiciones.json (las de B-Swim, de la más reciente a la más antigua). Se filtra en el
 *   navegador por texto, año y fechas. Los filtros van en la URL
 *   (?q=&anio=&desde=&hasta=): la búsqueda se puede enlazar y "atrás" la recupera.
 * - Detalle: ?id=<competición> -> GET /api/competiciones/<id>.json, con los resultados ya agrupados
 *   prueba por prueba y ordenados en el servidor (posición, si no puntuación, si no tiempo).
 */
(function () {
  'use strict';

  var POR_PAGINA = 30;
  var FILTROS = ['q', 'anio', 'desde', 'hasta'];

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

  var numero = new Intl.NumberFormat('es-ES');

  function formatoFecha(iso, opciones) {
    if (!iso) return 'Sin fecha';
    return new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', opciones || { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /* "12 dic 2026", "12–13 dic 2026", "30 nov – 1 dic 2026"… */
  function rangoFechas(desde, hasta) {
    if (!desde) return 'Sin fecha';
    if (!hasta || hasta === desde) return formatoFecha(desde);
    var mismoAnio = desde.slice(0, 4) === hasta.slice(0, 4);
    var mismoMes = mismoAnio && desde.slice(5, 7) === hasta.slice(5, 7);
    if (mismoMes) return Number(desde.slice(8)) + '–' + formatoFecha(hasta);
    return formatoFecha(desde, mismoAnio ? { day: 'numeric', month: 'short' } : undefined) + ' – ' + formatoFecha(hasta);
  }

  function esMayusculas(t) { return t === t.toUpperCase() && t !== t.toLowerCase(); }

  /* "Nombre, APELLIDOS" o "APELLIDOS, Nombre" -> "Nombre APELLIDOS" (igual que en nadadores y rankings). */
  function nombreVisible(nombre) {
    var p = String(nombre).split(',').map(function (t) { return t.trim(); });
    if (p.length === 2 && p[0] && p[1]) {
      return esMayusculas(p[0]) && !esMayusculas(p[1]) ? p[1] + ' ' + p[0] : p[0] + ' ' + p[1];
    }
    return String(nombre).replace(/\s+/g, ' ').trim();
  }

  /* Año de nacimiento con dos cifras -> cuatro. */
  function nacimiento(a) {
    if (!a) return '';
    a = String(a);
    if (a.length === 4) return a;
    return (Number(a) > new Date().getFullYear() % 100 ? '19' : '20') + a.padStart(2, '0');
  }

  function pide(ruta) {
    return fetch(ruta).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /* ---------- lista ---------- */

  var estado = { comps: [], visibles: POR_PAGINA, detalle: null, desdeLista: false };

  function filtrosActuales() {
    return {
      q: $('f-q').value.trim(),
      anio: $('f-anio').value,
      desde: $('f-desde').value,
      hasta: $('f-hasta').value
    };
  }

  function filtrar(lista, f) {
    var palabras = sinTildes(f.q).split(/[\s,]+/).filter(Boolean);
    return lista.filter(function (c) {
      var fin = c.fecha_fin || c.fecha;
      return (!f.anio || c.fecha.slice(0, 4) === f.anio || fin.slice(0, 4) === f.anio) &&
        (!f.desde || fin >= f.desde) &&   // la competición se solapa con el intervalo elegido
        (!f.hasta || c.fecha <= f.hasta) &&
        palabras.every(function (p) { return c.busqueda.indexOf(p) !== -1; });
    });
  }

  function pintaLista() {
    var f = filtrosActuales();
    var hallados = filtrar(estado.comps, f);
    var mostrados = hallados.slice(0, estado.visibles);

    $('cp-lista').innerHTML = mostrados.map(function (c) {
      var detalle = [
        c.sede,
        c.piscina ? 'Piscina ' + c.piscina + ' m' : '',
        numero.format(c.n_resultados) + ' resultados'
      ].filter(Boolean).join(' · ');
      return '<li><a class="fila" href="?id=' + encodeURIComponent(c.id) + '" data-id="' + esc(c.id) + '">' +
        '<div><strong>' + esc(c.nombre) + '</strong><small>' + esc(detalle) + '</small></div>' +
        '<span class="etiqueta">' + esc(rangoFechas(c.fecha, c.fecha_fin)) + '</span></a></li>';
    }).join('');

    var activos = FILTROS.some(function (k) { return f[k]; });
    $('cp-estado').textContent = !estado.comps.length ? ''
      : !hallados.length ? 'No hay competiciones que coincidan con los filtros.'
      : activos ? numero.format(hallados.length) + (hallados.length === 1 ? ' competición encontrada.' : ' competiciones encontradas.')
      : '';

    var resto = hallados.length - mostrados.length;
    $('cp-mas').hidden = resto <= 0;
    $('cp-mas').textContent = 'Mostrar más (' + numero.format(resto) + ' restantes)';
  }

  /* Los filtros se guardan en la URL sin crear entradas nuevas en el historial. */
  function guardaFiltros() {
    var f = filtrosActuales(), p = new URLSearchParams();
    FILTROS.forEach(function (k) { if (f[k]) p.set(k, f[k]); });
    var qs = p.toString();
    history.replaceState(null, '', qs ? '?' + qs : location.pathname);
  }

  function leeFiltros(params) {
    $('f-q').value = params.get('q') || '';
    $('f-desde').value = params.get('desde') || '';
    $('f-hasta').value = params.get('hasta') || '';
    var anio = params.get('anio') || '';
    $('f-anio').value = $('f-anio').querySelector('option[value="' + CSS.escape(anio) + '"]') ? anio : '';
  }

  function cambiaFiltro() {
    estado.visibles = POR_PAGINA;
    guardaFiltros();
    pintaLista();
  }

  /* ---------- detalle ---------- */

  function pintaDetalle(c) {
    $('cp-nombre').textContent = c.nombre;
    var nadadores = c.n_nadadores ? numero.format(c.n_nadadores) + ' nadadores' : '';
    $('cp-datos').textContent = [
      rangoFechas(c.fecha, c.fecha_fin),
      c.sede,
      c.piscina ? 'Piscina ' + c.piscina + ' m' : '',
      numero.format(c.pruebas.length) + ' pruebas',
      nadadores
    ].filter(Boolean).join(' · ');

    var sel = $('f-prueba');
    while (sel.options.length > 1) sel.remove(1); // se conserva "Todas las pruebas"
    c.pruebas.forEach(function (p, i) {
      var o = document.createElement('option');
      o.value = String(i);
      o.textContent = tituloPrueba(p);
      sel.appendChild(o);
    });
    sel.value = '';
    $('f-nadador').value = '';
    pintaPruebas();
  }

  function tituloPrueba(p) {
    return (p.numero ? 'Prueba ' + p.numero + ' · ' : '') + p.nombre;
  }

  function coincide(f, palabras) {
    if (!palabras.length) return true;
    var t = sinTildes([f.nombre, f.club, f.relevistas].join(' '));
    return palabras.every(function (p) { return t.indexOf(p) !== -1; });
  }

  /* Columnas de una prueba: solo las que tienen algún dato. */
  function columnas(p) {
    var hay = { posicion: false, puntos: false, club: false, nacimiento: false };
    p.bloques.forEach(function (b) {
      b.filas.forEach(function (f) {
        Object.keys(hay).forEach(function (k) { if (f[k] != null && f[k] !== '') hay[k] = true; });
      });
    });
    return hay;
  }

  function htmlFila(f, col, p) {
    var nombre = p.relevo ? esc(f.nombre) : esc(nombreVisible(f.nombre));
    if (f.relevistas) nombre += '<small class="cp-relevistas">' + esc(f.relevistas) + '</small>';
    if (f.record) nombre += ' <span class="cp-record" title="Récord">R ' + esc(f.record) + '</span>';
    var marca = f.tiempo
      ? '<td class="cp-tiempo">' + esc(f.tiempo) + '</td>'
      : '<td class="cp-estado">' + esc(f.estado || '–') + '</td>';
    return '<tr' + (f.tiempo ? '' : ' class="cp-sin-marca"') + '>' +
      (col.posicion ? '<td class="cp-pos' + (f.posicion != null && f.posicion <= 3 ? ' cp-podio' : '') + '">' + (f.posicion != null ? f.posicion : '–') + '</td>' : '') +
      '<td class="cp-nadador">' + nombre + '</td>' +
      '<td class="cp-sec">' + esc(f.clase) + '</td>' +
      (col.nacimiento ? '<td class="cp-sec">' + esc(nacimiento(f.nacimiento)) + '</td>' : '') +
      (col.club ? '<td class="cp-sec">' + esc(f.club) + '</td>' : '') +
      marca +
      (col.puntos ? '<td class="cp-puntos">' + (f.puntos != null ? f.puntos : '') + '</td>' : '') +
      '</tr>';
  }

  function htmlPrueba(p, palabras) {
    var col = columnas(p);
    // Clases de ancho fijo: todas las tablas de una prueba alinean sus columnas.
    var cab = (col.posicion ? '<th class="cp-c-pos">#</th>' : '') +
      '<th>' + (p.relevo ? 'Equipo' : 'Nadador') + '</th><th class="cp-c-clase">Clase</th>' +
      (col.nacimiento ? '<th class="cp-c-anio">Año</th>' : '') +
      (col.club ? '<th class="cp-c-club">Club</th>' : '') +
      '<th class="cp-c-tiempo">Tiempo</th>' +
      (col.puntos ? '<th class="cp-c-puntos">Puntos</th>' : '');

    var bloques = p.bloques.map(function (b) {
      var filas = b.filas.filter(function (f) { return coincide(f, palabras); });
      if (!filas.length) return '';
      return (b.titulo ? '<h3 class="cp-bloque">' + esc(b.titulo) + '</h3>' : '') +
        '<div class="cp-tabla-wrap"><table class="cp-tabla"><thead><tr>' + cab + '</tr></thead><tbody>' +
        filas.map(function (f) { return htmlFila(f, col, p); }).join('') + '</tbody></table></div>';
    }).join('');
    if (!bloques) return '';

    var info = [
      p.fecha ? formatoFecha(p.fecha, { weekday: 'short', day: 'numeric', month: 'short' }) : '',
      p.hora,
      numero.format(p.resultados) + (p.resultados === 1 ? ' resultado' : ' resultados')
    ].filter(Boolean).join(' · ');
    return '<section class="cp-prueba"><h2 class="cp-prueba-titulo">' + esc(tituloPrueba(p)) +
      ' <small>' + esc(info) + '</small></h2>' + bloques + '</section>';
  }

  function pintaPruebas() {
    var c = estado.detalle;
    var elegida = $('f-prueba').value;
    var palabras = sinTildes($('f-nadador').value).split(/[\s,]+/).filter(Boolean);
    var pruebas = elegida === '' ? c.pruebas : [c.pruebas[Number(elegida)]];
    var html = pruebas.map(function (p) { return htmlPrueba(p, palabras); }).join('');
    $('cp-pruebas').innerHTML = html ||
      '<div class="cp-vacio">' + (c.pruebas.length ? 'Ningún resultado coincide con la búsqueda.' : 'Esta competición no tiene resultados.') + '</div>';
  }

  /* ---------- navegación ---------- */

  var peticion = 0;

  /* Muestra el detalle o la lista según ?id= de la URL. */
  function muestraSegunUrl() {
    var params = new URLSearchParams(location.search);
    var id = params.get('id');
    $('cp-lista-vista').hidden = !!id;
    $('cp-detalle').hidden = !id;
    window.scrollTo(0, 0);

    if (!id) {
      estado.detalle = null;
      document.title = 'Competiciones · Spanish Paraswimming';
      leeFiltros(params);
      pintaLista();
      return;
    }

    var n = ++peticion; // si se abre otra antes de que llegue esta respuesta, se descarta
    $('cp-nombre').textContent = 'Cargando…';
    $('cp-datos').textContent = '';
    $('cp-pruebas').innerHTML = '';
    pide('/api/competiciones/' + encodeURIComponent(id) + '.json').then(function (c) {
      if (n !== peticion) return;
      estado.detalle = c;
      document.title = c.nombre + ' · Spanish Paraswimming';
      pintaDetalle(c);
    }).catch(function (e) {
      if (n !== peticion) return;
      $('cp-nombre').textContent = 'Competición no disponible';
      $('cp-pruebas').innerHTML = '<div class="cp-error">' + (/404/.test(e.message)
        ? 'No existe esta competición (puede que haya cambiado al actualizar los datos).'
        : 'No se han podido cargar los resultados. Comprueba que el servidor está en marcha (<code>npm start</code>).') + '</div>';
    });
  }

  function abre(id) {
    estado.desdeLista = true;
    history.pushState(null, '', '?id=' + encodeURIComponent(id));
    muestraSegunUrl();
  }

  function init() {
    var espera;
    $('f-q').addEventListener('input', function () {
      clearTimeout(espera);
      espera = setTimeout(cambiaFiltro, 150);
    });
    ['f-anio', 'f-desde', 'f-hasta'].forEach(function (id) {
      $(id).addEventListener('change', cambiaFiltro);
    });
    $('cp-filtros').addEventListener('submit', function (e) { e.preventDefault(); });
    $('cp-filtros').addEventListener('reset', function () { setTimeout(cambiaFiltro); }); // tras vaciar los campos
    $('cp-mas').addEventListener('click', function () { estado.visibles += POR_PAGINA; pintaLista(); });
    $('cp-lista').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-id]');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // nueva pestaña: comportamiento normal
      e.preventDefault();
      abre(a.getAttribute('data-id'));
    });
    $('cp-volver').addEventListener('click', function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      if (estado.desdeLista) { history.back(); return; } // vuelve a la lista con los filtros que tenía
      history.pushState(null, '', location.pathname);
      muestraSegunUrl();
    });
    $('f-prueba').addEventListener('change', pintaPruebas);
    var esperaNadador;
    $('f-nadador').addEventListener('input', function () {
      clearTimeout(esperaNadador);
      esperaNadador = setTimeout(pintaPruebas, 150);
    });
    window.addEventListener('popstate', function () {
      estado.desdeLista = false;
      muestraSegunUrl();
    });

    // El detalle no depende de la lista: si la URL trae ?id=, se pide ya.
    var conId = new URLSearchParams(location.search).has('id');
    if (conId) muestraSegunUrl();

    pide('/api/competiciones.json').then(function (lista) {
      estado.comps = lista.map(function (c) {
        c.busqueda = sinTildes([c.nombre, c.sede].join(' '));
        return c;
      });
      var anios = {};
      lista.forEach(function (c) { if (c.fecha) anios[c.fecha.slice(0, 4)] = true; });
      Object.keys(anios).sort().reverse().forEach(function (a) {
        var o = document.createElement('option');
        o.value = a; o.textContent = a;
        $('f-anio').appendChild(o);
      });
      $('cp-resumen').textContent = lista.length
        ? numero.format(lista.length) + ' competiciones con sus resultados completos.'
        : 'Todavía no hay datos. Ejecuta el scraper o copia tiempos.json en la carpeta datos.';
      if (!new URLSearchParams(location.search).has('id')) muestraSegunUrl(); // la URL puede haber cambiado
    }).catch(function () {
      $('cp-resumen').textContent = '';
      $('cp-estado').innerHTML = '<span class="cp-error">No se han podido cargar los datos. ' +
        'Comprueba que el servidor está en marcha (<code>npm start</code>).</span>';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
