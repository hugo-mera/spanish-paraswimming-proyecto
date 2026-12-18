/*
 * Descomprime /api/results.json (formato por columnas, ver backend/src/publico.js) en la lista de
 * resultados que esperan rankings.js y nadadores.js. Si los datos no están en ese formato (p. ej.,
 * la variable global DATOS de las pruebas), se devuelven tal cual.
 */
function expandeResultados(datos) {
  if (!datos || datos.formato !== 'columnas') return datos;
  var campos = Object.keys(datos.columnas);
  var lectores = campos.map(function (c) {
    var col = datos.columnas[c];
    return Array.isArray(col) ? function (i) { return col[i]; } : function (i) { return col.d[col.i[i]]; };
  });
  var resultados = new Array(datos.n);
  for (var i = 0; i < datos.n; i++) {
    var r = {};
    for (var k = 0; k < campos.length; k++) {
      var v = lectores[k](i);
      if (v != null) r[campos[k]] = v;
    }
    resultados[i] = r;
  }
  return { competiciones: datos.competiciones || [], resultados: resultados, perfiles: datos.perfiles || {} };
}
