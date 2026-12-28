// Graba frase por frase sin comprimir y arma un .zip para entrenar una voz de Piper:
// metadata.csv (archivo|texto) + un .wav mono de 22.050 Hz por frase.
const $ = id => document.getElementById(id);
const HZ = 22050;
const frases = (await (await fetch("frases.txt?v=20261228a")).text()).split(/\r?\n/).map(f => f.trim()).filter(Boolean);

// ---------- Almacenamiento: la clave es la frase, para que el orden pueda cambiar ----------
const base = await new Promise((ok, mal) => {
  const p = indexedDB.open("mi-voz", 1);
  p.onupgradeneeded = () => p.result.createObjectStore("tomas");
  p.onsuccess = () => ok(p.result);
  p.onerror = () => mal(p.error);
}).catch(() => null);
const almacen = (modo, f) => new Promise((ok, mal) => {
  const t = base.transaction("tomas", modo), p = f(t.objectStore("tomas"));
  t.oncomplete = () => ok(p.result);
  t.onerror = t.onabort = () => mal(t.error);
});
const hechas = new Set(base ? await almacen("readonly", a => a.getAllKeys()) : []);
navigator.storage?.persist?.().catch(() => {});

let actual = Math.max(0, frases.findIndex(f => !hechas.has(f)));
let contexto = null, microfono = null, captura = null, partes = null, ocupado = false;
const reproductor = new Audio();

function estado(msg, error = false) {
  $("estado").textContent = msg;
  $("estado").classList.toggle("error", error);
}

function pintar() {
  const listas = frases.filter(f => hechas.has(f)).length, frase = frases[actual];
  $("frase").textContent = frase;
  $("barra").value = listas / frases.length;
  $("avance").textContent = `Frase ${actual + 1} de ${frases.length} · ${listas} grabadas`;
  $("grabar").textContent = partes ? "Detener" : hechas.has(frase) ? "Grabar de nuevo" : "Grabar";
  $("grabar").classList.toggle("grabando", !!partes);
  $("grabar").disabled = ocupado || !base;
  $("anterior").disabled = ocupado || !!partes || actual === 0;
  $("siguiente").disabled = ocupado || !!partes || actual === frases.length - 1;
  $("escuchar").disabled = ocupado || !!partes || !hechas.has(frase);
  $("exportar").disabled = ocupado || !!partes || !listas;
}

async function prepararMicrofono() {
  if (microfono?.getAudioTracks()[0].readyState === "live" && contexto?.state === "running") return;
  microfono?.getTracks().forEach(t => t.stop());
  await contexto?.close().catch(() => {});
  // Sin filtros de llamada: recortan y deforman la voz.
  microfono = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  contexto = new AudioContext();
  await contexto.resume();
  const modulo = URL.createObjectURL(new Blob([`registerProcessor("captura", class extends AudioWorkletProcessor {
    process([e]) { if (e[0]) this.port.postMessage(e[0].slice()); return true; } });`], { type: "text/javascript" }));
  await contexto.audioWorklet.addModule(modulo);
  URL.revokeObjectURL(modulo);
  captura = new AudioWorkletNode(contexto, "captura");
  captura.port.onmessage = e => partes?.push(e.data);
  contexto.createMediaStreamSource(microfono).connect(captura).connect(contexto.destination); // salida muda
}

function wav(pcm) {
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const txt = (p, s) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  txt(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); txt(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, HZ, true); v.setUint32(28, HZ * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  txt(36, "data"); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((m, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, m)) * 32767, true));
  return v.buffer;
}

async function terminar() {
  const trozos = partes, frase = frases[actual];
  partes = null;
  const largo = trozos.reduce((a, t) => a + t.length, 0), hz = contexto.sampleRate, seg = largo / hz;
  if (seg < 0.8) return estado("Quedó muy corta. Toca Grabar, lee la frase y toca Detener.", true);
  const crudo = new Float32Array(largo);
  let p = 0;
  for (const t of trozos) { crudo.set(t, p); p += t.length; }
  // Se cuenta cuánto suena, no el máximo: el toque del botón es un golpe fuerte pero corto.
  let sonoras = 0, topes = 0;
  for (const m of crudo) { const a = Math.abs(m); if (a > 0.02) sonoras++; if (a > 0.99) topes++; }
  if (sonoras < largo * 0.05) return estado("Casi no se escucha. Acércate al micrófono y graba de nuevo.", true);
  if (topes > 20) return estado("Se saturó. Aléjate un poco o habla más suave y graba de nuevo.", true);
  const fuera = new OfflineAudioContext(1, Math.ceil(seg * HZ), HZ), fuente = fuera.createBufferSource();
  fuente.buffer = fuera.createBuffer(1, largo, hz);
  fuente.buffer.copyToChannel(crudo, 0);
  fuente.connect(fuera.destination);
  fuente.start();
  const pcm = (await fuera.startRendering()).getChannelData(0);
  await almacen("readwrite", a => a.put(wav(pcm), frase));
  hechas.add(frase);
  if (seg > 3 + frase.length / 6) return estado("Guardada, pero quedó muy larga. Escúchala por si se coló otro sonido.");
  const falta = frases.findIndex((f, i) => i > actual && !hechas.has(f));
  const pendiente = falta >= 0 ? falta : frases.findIndex(f => !hechas.has(f));
  if (pendiente < 0) return estado("¡Listas todas! Toca Guardar grabaciones.");
  actual = pendiente;
  estado("Guardada. Lee la siguiente.");
}

$("grabar").onclick = async () => {
  reproductor.pause();
  ocupado = true;
  pintar();
  try {
    if (partes) {
      await new Promise(r => setTimeout(r, 250)); // que no se corte la última sílaba
      await terminar();
    } else {
      await prepararMicrofono();
      partes = [];
      estado("Grabando… lee la frase y toca Detener.");
    }
  } catch (e) {
    partes = null;
    estado(e.name === "NotAllowedError" ? "Falta el permiso del micrófono. Actívalo en los ajustes del navegador."
      : e.name === "QuotaExceededError" ? "No queda espacio en el teléfono. Guarda las grabaciones y libera espacio."
      : "No se pudo grabar: " + e.message, true);
  }
  ocupado = false;
  pintar();
};

const mover = n => { reproductor.pause(); actual += n; estado(""); pintar(); };
$("anterior").onclick = () => mover(-1);
$("siguiente").onclick = () => mover(1);
$("escuchar").onclick = async () => {
  const datos = await almacen("readonly", a => a.get(frases[actual]));
  if (reproductor.src) URL.revokeObjectURL(reproductor.src);
  reproductor.src = URL.createObjectURL(new Blob([datos], { type: "audio/wav" }));
  reproductor.play().catch(() => estado("No se pudo reproducir. Toca Escuchar otra vez.", true));
};

// ---------- ZIP sin compresión ----------
const TABLA = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = b => { let c = -1; for (const x of b) c = TABLA[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

function zip(archivos) {
  const cuerpo = [], indice = [];
  let pos = 0, tamIndice = 0;
  for (const [nombre, datos] of archivos) {
    const n = new TextEncoder().encode(nombre), crc = crc32(datos);
    const cab = (firma, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30)), o = extra ? 2 : 0;
      v.setUint32(0, firma, true);
      if (extra) v.setUint16(4, 20, true);
      v.setUint16(4 + o, 20, true); v.setUint16(6 + o, 0x800, true); v.setUint16(12 + o, 0x21, true);
      v.setUint32(14 + o, crc, true); v.setUint32(18 + o, datos.length, true); v.setUint32(22 + o, datos.length, true);
      v.setUint16(26 + o, n.length, true);
      if (extra) v.setUint32(42, pos, true);
      return v.buffer;
    };
    cuerpo.push(cab(0x04034b50, false), n, datos);
    indice.push(cab(0x02014b50, true), n);
    pos += 30 + n.length + datos.length;
    tamIndice += 46 + n.length;
  }
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamIndice, true); fin.setUint32(16, pos, true);
  return new Blob([...cuerpo, ...indice, fin.buffer], { type: "application/zip" });
}

let paquete = null;
$("exportar").onclick = async () => {
  // Armar el archivo tarda; en iPhone Compartir exige un toque reciente, por eso puede pedir un segundo toque.
  if (!paquete || paquete.tomas !== hechas.size) {
    ocupado = true; pintar(); estado("Armando el archivo…");
    try {
      const archivos = [], filas = [];
      for (const [i, f] of frases.entries()) {
        if (!hechas.has(f)) continue;
        const nombre = `frase_${String(i + 1).padStart(3, "0")}.wav`;
        archivos.push([nombre, new Uint8Array(await almacen("readonly", a => a.get(f)))]);
        filas.push(`${nombre}|${f}`);
      }
      archivos.push(["metadata.csv", new TextEncoder().encode(filas.join("\n") + "\n")]);
      paquete = { tomas: hechas.size, archivo: new File([zip(archivos)], "mi-voz.zip", { type: "application/zip" }) };
    } catch (e) {
      estado("No se pudo armar el archivo: " + e.message, true);
      return;
    } finally { ocupado = false; pintar(); }
  }
  const { archivo } = paquete;
  if (navigator.canShare?.({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo] });
      return estado("Listo. Las grabaciones siguen también en este teléfono.");
    } catch (e) {
      if (e.name === "AbortError") return estado("");
      if (e.name === "NotAllowedError") return estado("Archivo listo. Toca Guardar grabaciones otra vez.");
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(archivo);
  a.download = archivo.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  estado("Descargado como mi-voz.zip.");
};

// Una regrabación no cambia la cantidad: hay que rehacer el paquete igual.
$("grabar").addEventListener("click", () => { paquete = null; });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden || !partes) return;
  partes = null;
  estado("Se interrumpió la grabación. Graba esta frase de nuevo.", true);
  pintar();
});
if (!base) estado("Este navegador no deja guardar grabaciones. Sal del modo incógnito y vuelve a abrir.", true);
pintar();
