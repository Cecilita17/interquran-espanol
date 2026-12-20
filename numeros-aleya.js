// Marcador visual al final del texto árabe, separado de las palabras y sus glosas.
const cifrasAleya = new Intl.NumberFormat('ar-u-nu-arab',{useGrouping:false});
function numeroAleya(numero){
  return '<bdi class="numero-aleya" lang="ar" dir="ltr">'+cifrasAleya.format(numero)+'</bdi>';
}
function textoSinNumeroAleya(texto){
  return texto.replace(/\s*۝\s*[0-9٠-٩۰-۹]*\s*$/u,'');
}
