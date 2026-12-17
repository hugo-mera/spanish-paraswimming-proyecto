/* "¿No ves tu tiempo?" · formulario para solicitar que se añada un tiempo (frontend/js/components/solicitud.js)
 *
 * Uso: incluir este script y poner botones con el atributo data-solicitud. Si el botón lleva
 * data-nombre, data-sexo, data-anio, data-clase o data-club, el formulario se abre con esos datos.
 * Envía a POST /api/solicitudes; el administrador la revisa en su panel.
 * Los datos nunca se insertan como HTML: el marcado de abajo es fijo y los valores van por .value / textContent.
 */
(function () {
  'use strict';

  var MARCADO =
    '<form class="sol-form" novalidate>' +
    '<div class="sol-cab"><h2>¿No ves tu tiempo?</h2>' +
    '<button type="button" class="sol-cerrar" data-cerrar aria-label="Cerrar">×</button></div>' +
    '<p class="sol-intro">Envíanos los datos y el enlace a los resultados oficiales. Lo revisaremos y, si es correcto, lo añadiremos.</p>' +
    '<p class="sol-nota"><strong>Solo se aceptan tiempos con cronometraje electrónico.</strong> Los tiempos manuales (crono de mano) no se incluyen.</p>' +

    '<fieldset><legend>Nadador</legend><div class="sol-rejilla">' +
    campo('Nombre y apellidos', '<input name="nombre" required maxlength="80" autocomplete="name">', 'nombre', 'sol-ancho') +
    campo('Sexo', '<select name="sexo" required><option value="">—</option><option value="M">Masculino</option><option value="F">Femenino</option></select>', 'sexo') +
    campo('Año de nacimiento', '<input name="anio_nacimiento" required inputmode="numeric" maxlength="4" placeholder="2004">', 'anio_nacimiento') +
    campo('Clase', '<input name="clase" required maxlength="4" placeholder="S8" autocapitalize="characters">', 'clase') +
    campo('Club <span>(opcional)</span>', '<input name="club" maxlength="80">', 'club') +
    '</div></fieldset>' +

    '<fieldset><legend>Prueba</legend><div class="sol-rejilla">' +
    campo('Distancia', '<select name="distancia" required><option value="">—</option>' +
      ['25', '50', '75', '100', '150', '200', '400', '800', '1500'].map(function (d) { return '<option value="' + d + '">' + d + ' m</option>'; }).join('') +
      '</select>', 'distancia') +
    campo('Estilo', '<select name="estilo" required><option value="">—</option><option value="libre">Libre</option>' +
      '<option value="espalda">Espalda</option><option value="braza">Braza</option><option value="mariposa">Mariposa</option>' +
      '<option value="estilos">Estilos</option></select>', 'estilo') +
    campo('Piscina', '<select name="piscina_m" required><option value="">—</option><option value="50">50 m</option><option value="25">25 m</option></select>', 'piscina_m') +
    campo('Tiempo', '<input name="tiempo" required maxlength="8" placeholder="1:05.32" inputmode="decimal" autocomplete="off">', 'tiempo') +
    '</div></fieldset>' +

    '<fieldset><legend>Competición</legend><div class="sol-rejilla">' +
    campo('Nombre de la competición', '<input name="competicion_nombre" required maxlength="120">', 'competicion_nombre', 'sol-ancho') +
    campo('Sede <span>(opcional)</span>', '<input name="sede" maxlength="80">', 'sede') +
    campo('Fecha de la prueba', '<input name="fecha_prueba" type="date" required min="1960-01-01">', 'fecha_prueba') +
    campo('Enlace a los resultados', '<input name="url" type="url" required maxlength="500" placeholder="https://…">', 'url', 'sol-ancho',
      'Página o PDF oficial de resultados donde aparezca el tiempo. Lo usamos para comprobarlo.') +
    '</div></fieldset>' +

    '<fieldset><legend>Contacto</legend><div class="sol-rejilla">' +
    campo('Correo <span>(opcional)</span>', '<input name="contacto" type="email" maxlength="120" autocomplete="email">', 'contacto', 'sol-ancho',
      'Solo para avisarte o preguntarte algo sobre esta solicitud.') +
    campo('Comentario <span>(opcional)</span>', '<textarea name="comentario" maxlength="500" rows="3"></textarea>', 'comentario', 'sol-ancho') +
    '</div></fieldset>' +

    // Campo trampa para robots: oculto a las personas y a los lectores de pantalla.
    '<div class="sol-trampa" aria-hidden="true"><label>No rellenar <input name="web" tabindex="-1" autocomplete="off"></label></div>' +

    '<label class="sol-check"><input type="checkbox" name="crono"> Confirmo que es un tiempo con cronometraje electrónico.</label>' +
    '<small class="sol-error" data-error="crono"></small>' +

    '<div class="sol-acciones"><button class="sol-enviar">Enviar solicitud</button>' +
    '<button type="button" class="sol-sec" data-cerrar>Cancelar</button></div>' +
    '<p class="sol-msg" data-msg role="alert"></p>' +
    '</form>' +
    '<div class="sol-gracias" hidden><h2>Solicitud enviada</h2>' +
    '<p>Gracias. La revisaremos y, si el tiempo es correcto, aparecerá en la web.</p>' +
    '<div class="sol-acciones"><button type="button" class="sol-sec" data-cerrar>Cerrar</button></div></div>';

  function campo(etiqueta, control, nombre, clase, ayuda) {
    return '<label class="sol-campo' + (clase ? ' ' + clase : '') + '">' + etiqueta + control +
      (ayuda ? '<small class="sol-ayuda">' + ayuda + '</small>' : '') +
      '<small class="sol-error" data-error="' + nombre + '"></small></label>';
  }

  var CAMPOS = ['nombre', 'sexo', 'anio_nacimiento', 'club', 'clase', 'distancia', 'estilo', 'piscina_m', 'tiempo',
    'fecha_prueba', 'competicion_nombre', 'sede', 'url', 'contacto', 'comentario', 'web'];

  var dialogo = null;

  function crear() {
    dialogo = document.createElement('dialog');
    dialogo.className = 'sol-dialogo';
    dialogo.setAttribute('aria-labelledby', 'sol-titulo');
    dialogo.innerHTML = MARCADO; // marcado fijo, sin datos
    dialogo.querySelector('h2').id = 'sol-titulo';
    document.body.appendChild(dialogo);

    var form = dialogo.querySelector('form');
    form.elements.fecha_prueba.max = new Date().toISOString().slice(0, 10);
    dialogo.addEventListener('click', function (e) {
      if (e.target.closest('[data-cerrar]') || e.target === dialogo) dialogo.close(); // clic fuera del cuadro
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); enviar(form); });
  }

  function limpiarErrores(form) {
    form.querySelectorAll('[data-error]').forEach(function (s) { s.textContent = ''; });
    form.querySelectorAll('.invalido').forEach(function (l) { l.classList.remove('invalido'); });
  }

  function mostrarErrores(form, campos) {
    var primero = null;
    Object.keys(campos || {}).forEach(function (k) {
      var s = form.querySelector('[data-error="' + k + '"]');
      if (!s) return;
      s.textContent = campos[k];
      var l = s.closest('.sol-campo') || s.previousElementSibling;
      if (l) l.classList.add('invalido');
      if (!primero) primero = form.elements[k];
    });
    if (primero && primero.focus) primero.focus();
  }

  function enviar(form) {
    var msg = form.querySelector('[data-msg]');
    var boton = form.querySelector('.sol-enviar');
    limpiarErrores(form);
    msg.textContent = '';
    var datos = {};
    CAMPOS.forEach(function (k) { datos[k] = form.elements[k].value.trim(); });
    datos.crono = form.elements.crono.checked;
    if (!datos.crono) {
      mostrarErrores(form, { crono: 'Solo se aceptan tiempos con cronometraje electrónico.' });
      return;
    }
    boton.disabled = true;
    fetch('/api/solicitudes', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(datos)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (res) {
      if (res.ok) {
        form.hidden = true;
        dialogo.querySelector('.sol-gracias').hidden = false;
        dialogo.querySelector('.sol-gracias button').focus();
        return;
      }
      msg.textContent = res.d.error || 'No se ha podido enviar la solicitud.';
      if (res.d.campos) mostrarErrores(form, res.d.campos);
    }).catch(function () {
      msg.textContent = 'No se ha podido conectar con el servidor. Inténtalo más tarde.';
    }).then(function () { boton.disabled = false; });
  }

  /** Abre el formulario vacío o con los datos del botón (data-nombre, data-sexo, data-anio, data-clase, data-club). */
  function abrir(boton) {
    if (!dialogo) crear();
    var form = dialogo.querySelector('form');
    var d = (boton && boton.dataset) || {};
    form.reset();
    limpiarErrores(form);
    form.querySelector('[data-msg]').textContent = '';
    form.hidden = false;
    dialogo.querySelector('.sol-gracias').hidden = true;
    form.elements.nombre.value = d.nombre || '';
    form.elements.sexo.value = d.sexo || '';
    form.elements.anio_nacimiento.value = d.anio || '';
    form.elements.clase.value = d.clase || '';
    form.elements.club.value = d.club || '';
    dialogo.showModal();
    var primero = CAMPOS.map(function (k) { return form.elements[k]; })
      .filter(function (c) { return !c.value && c.name !== 'web'; })[0];
    (primero || form.elements.nombre).focus();
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-solicitud]');
    if (b) abrir(b);
  });
})();
