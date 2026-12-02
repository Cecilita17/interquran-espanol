// Las claves son las mismas que ya usaban el lector y Mi biblioteca.
const datosPersonales = (() => {
  function leer(clave, alternativa) {
    try { return JSON.parse(localStorage.getItem(clave)) ?? alternativa; }
    catch (e) { return alternativa; }
  }

  function guardar(clave, valor) {
    localStorage.setItem(clave, JSON.stringify(valor));
    dispatchEvent(new Event('interquran:datos-personales'));
  }

  function favoritas() {
    const valor = leer('savedAyahs', []);
    return Array.isArray(valor) ? valor : [];
  }

  function alternarFavorita(k) {
    const actuales = favoritas();
    const siguientes = actuales.includes(k) ? actuales.filter(x => x !== k) : [...actuales, k];
    guardar('savedAyahs', siguientes);
    return siguientes.includes(k);
  }

  function notas() {
    const valor = leer('qnotes', {});
    return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {};
  }

  function tieneNota(k) {
    return !!notas()[k]?.t?.trim();
  }

  function guardarNota(k, t) {
    const actuales = notas();
    if (t.trim()) {
      if (actuales[k]?.t === t) return;
      actuales[k] = { t, u: Date.now() };
    } else {
      if (!Object.hasOwn(actuales, k)) return;
      delete actuales[k];
    }
    guardar('qnotes', actuales);
  }

  function pintarFavorita(boton, activa) {
    boton.textContent = activa ? '♥' : '♡';
    boton.classList.toggle('active', activa);
    boton.setAttribute('aria-pressed', String(activa));
    boton.setAttribute('aria-label', activa ? 'Quitar aleya de favoritas' : 'Guardar aleya en favoritas');
  }

  function alCambiar(actualizar) {
    addEventListener('interquran:datos-personales', actualizar);
    addEventListener('pageshow', actualizar);
    addEventListener('storage', e => {
      if (e.key === null || e.key === 'savedAyahs' || e.key === 'qnotes') actualizar();
    });
  }

  return { favoritas, alternarFavorita, notas, tieneNota, guardarNota, pintarFavorita, alCambiar };
})();
