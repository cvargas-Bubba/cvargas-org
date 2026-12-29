// Texto → MP3 con Piper, dentro del navegador. Worker clásico: las tres librerías usan importScripts.
const CDN = "https://cdn.jsdelivr.net/npm/";
const ORT = CDN + "onnxruntime-web@1.31.1/dist/";
const FONEMAS = CDN + "@diffusionstudio/piper-wasm@1.0.0/build/";
const VOCES = "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/";
importScripts(ORT + "ort.wasm.min.js", FONEMAS + "piper_phonemize.js", CDN + "@breezystack/lamejs@1.2.7/dist/lamejs.iife.js");
ort.env.wasm.wasmPaths = ORT;
ort.env.wasm.numThreads = 1; // GitHub Pages no permite SharedArrayBuffer

let sesion = null, config = null, vozCargada = null;

// Descarga con progreso y guarda en el navegador, para no repetir los 60+ MB.
async function bajar(url, avisar) {
  const cache = await caches.open("voces-v1").catch(() => null);
  const guardada = await cache?.match(url);
  if (guardada) return guardada.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok) throw new Error("No se pudo descargar la voz (" + r.status + ").");
  const total = Number(r.headers.get("Content-Length")) || 0;
  const lector = r.body.getReader(), partes = [];
  let cargado = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value);
    cargado += value.length;
    if (avisar && total) postMessage({ tipo: "descarga", fraccion: cargado / total, mb: Math.round(total / 1e6) });
  }
  if (total && cargado < total) throw new Error("La descarga de la voz se cortó. Inténtalo de nuevo.");
  const blob = new Blob(partes);
  await cache?.put(url, new Response(blob)).catch(() => {}); // sin espacio: funciona igual, sin guardar
  return blob.arrayBuffer();
}

// Voz propia: el archivo lo elige la persona (app.js lo guarda en esta caché) y nunca se publica.
// Todas salen de grabar/entrenar-mi-voz.ipynb, así que la configuración es fija y basta con el .onnx.
const CONFIG_MIA = {
  audio: { sample_rate: 22050 }, espeak: { voice: "es-419" },
  inference: { noise_scale: 0.667, length_scale: 1, noise_w: 0.8 },
};
async function cargarMia() {
  const guardada = await (await caches.open("mi-voz")).match("mi-voz.onnx");
  if (!guardada) throw new Error("El navegador borró tu voz. Vuelve a cargarla en «Usar mi propia voz».");
  try {
    sesion = await ort.InferenceSession.create(await guardada.arrayBuffer(), { executionProviders: ["wasm"] });
  } catch (e) {
    console.error(e);
    throw new Error("No se pudo abrir tu voz. Vuelve a cargar el archivo mi-voz.onnx.");
  }
  config = CONFIG_MIA;
}

async function cargarVoz(ruta) {
  if (ruta === vozCargada) return;
  await sesion?.release();
  sesion = vozCargada = null;
  if (ruta === "mia") await cargarMia();
  else {
    config = JSON.parse(new TextDecoder().decode(await bajar(VOCES + ruta + ".onnx.json")));
    sesion = await ort.InferenceSession.create(await bajar(VOCES + ruta + ".onnx", true), { executionProviders: ["wasm"] });
  }
  vozCargada = ruta;
}

// El programa de fonemas termina al ejecutarse, así que se crea uno por frase (los archivos quedan en memoria).
let archivosFonemas = null;
async function fonemas(texto) {
  archivosFonemas ??= Promise.all([bajar(FONEMAS + "piper_phonemize.wasm"), bajar(FONEMAS + "piper_phonemize.data")]);
  let wasm, datos;
  try { [wasm, datos] = await archivosFonemas; } catch (e) { archivosFonemas = null; throw e; }
  const ids = [];
  const modulo = await createPiperPhonemize({
    wasmBinary: wasm,
    getPreloadedPackage: () => datos,
    locateFile: (f) => FONEMAS + f,
    print: (l) => ids.push(...JSON.parse(l).phoneme_ids),
    printErr: (l) => console.warn(l),
  });
  modulo.callMain(["-l", config.espeak.voice, "--input", JSON.stringify([{ text: texto }]), "--espeak_data", "/espeak-ng-data"]);
  return ids;
}

// "$12.500" → "12500 pesos"; "1.500" → "1500" (en Chile el punto separa miles)
function normalizar(t) {
  return t
    .replace(/\d{1,3}(\.\d{3})+(?!\d)/g, (n) => n.replaceAll(".", ""))
    .replace(/\$\s*(\d+)/g, "$1 pesos");
}

function frases(texto) {
  const salida = [];
  for (const f of normalizar(texto).replace(/([.!?…]+["»)]?)\s+/g, "$1\n").split("\n")) {
    let resto = f.trim();
    while (resto.length > 300) { // las frases muy largas consumen mucha memoria
      const zona = resto.slice(0, 300);
      const corte = Math.max(zona.lastIndexOf(", "), zona.lastIndexOf("; "));
      const fin = corte > 80 ? corte + 1 : zona.lastIndexOf(" ") > 0 ? zona.lastIndexOf(" ") : 300;
      salida.push(resto.slice(0, fin));
      resto = resto.slice(fin).trim();
    }
    if (/[\p{L}\p{N}]/u.test(resto)) salida.push(resto);
  }
  return salida;
}

async function generar({ texto, voz, lentitud }) {
  const lista = frases(texto);
  if (!lista.length) throw new Error("Ese texto no tiene nada que se pueda leer en voz alta.");
  await cargarVoz(voz);
  const hz = config.audio.sample_rate, inf = config.inference;
  const mp3 = new lamejs.Mp3Encoder(1, hz, 64), partes = [];
  const agregar = (pcm) => {
    for (let i = 0; i < pcm.length; i += 1152) partes.push(mp3.encodeBuffer(pcm.subarray(i, i + 1152)));
  };
  for (let n = 0; n < lista.length; n++) {
    postMessage({ tipo: "avance", hecho: n, total: lista.length });
    const ids = await fonemas(lista[n]);
    const { output } = await sesion.run({
      input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor("int64", [BigInt(ids.length)], [1]),
      scales: new ort.Tensor("float32", [inf.noise_scale, inf.length_scale * lentitud, inf.noise_w], [3]),
    });
    let max = 0.01;
    for (const v of output.data) max = Math.max(max, Math.abs(v));
    agregar(Int16Array.from(output.data, (v) => (v / max) * 30000)); // volumen parejo entre frases
    agregar(new Int16Array(Math.round(hz * 0.25)));
  }
  partes.push(mp3.flush());
  return new Blob(partes, { type: "audio/mpeg" });
}

onmessage = async ({ data }) => {
  try {
    postMessage({ tipo: "listo", valor: await generar(data) });
  } catch (e) {
    console.error(e);
    postMessage({ tipo: "error", mensaje: e?.message || String(e) });
  }
};
