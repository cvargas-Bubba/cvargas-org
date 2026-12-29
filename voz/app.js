const $ = id => document.getElementById(id);

// ---------- Motores (cada uno en su Worker) ----------
const MOTORES = {
  voz: () => new Worker("worker-voz.js?v=20261229a"),
  texto: () => new Worker("worker-texto.js?v=20261228b", { type: "module" }),
};
let motor = null, motorTipo = null;

function pedir(tipo, datos, mostrar, verbo) {
  // Uno a la vez: los dos modelos juntos pueden agotar la memoria de un teléfono.
  if (motorTipo !== tipo) {
    motor?.terminate();
    motor = MOTORES[tipo]();
    motorTipo = tipo;
  }
  return new Promise((ok, mal) => {
    motor.onmessage = ({ data: d }) => {
      if (d.tipo === "descarga") {
        mostrar(d.fraccion > 0.999 ? "Preparando…"
          : `Descargando (solo la primera vez, ${d.mb} MB)… ${Math.round(d.fraccion * 100)}%`);
      } else if (d.tipo === "avance") {
        mostrar(verbo + (d.total > 1 ? ` ${Math.round(d.hecho / d.total * 100)}%` : ""));
      } else if (d.tipo === "listo") ok(d.valor);
      else mal(new Error(/fetch|network|load failed/i.test(d.mensaje) ? "Falló la descarga. Revisa tu conexión." : d.mensaje));
    };
    motor.onerror = () => {
      motor.terminate();
      motor = motorTipo = null;
      mal(new Error("No se pudo iniciar. Revisa tu conexión y actualiza el navegador."));
    };
    motor.postMessage(datos);
  });
}

// Sin esto el teléfono apaga la pantalla y detiene el proceso.
async function despierto(tarea) {
  const bloqueo = await navigator.wakeLock?.request("screen").catch(() => null);
  try { return await tarea(); } finally { bloqueo?.release(); }
}

// ---------- Texto a audio ----------
const campos = ["texto", "voz", "velocidad"];
let archivo = null, url = null;

function estado(msg, error = false) {
  $("estado").textContent = msg;
  $("estado").classList.toggle("error", error);
}

// Si cambia el texto o la voz, el audio anterior ya no corresponde: se descarta
// para no mandar por error un mensaje viejo.
function descartar() {
  $("audio").pause();
  $("resultado").hidden = true;
  archivo = null;
}

for (const c of campos) {
  const guardado = localStorage.getItem("tv2-" + c);
  if (guardado !== null) $(c).value = guardado;
  if (!$(c).value && c !== "texto") $(c).selectedIndex = c === "velocidad" ? 1 : 0;
  $(c).addEventListener("input", () => {
    localStorage.setItem("tv2-" + c, $(c).value);
    $("cuenta").textContent = $("texto").value.length;
    descartar();
    estado("");
  });
}
$("cuenta").textContent = $("texto").value.length;

// ---------- Mi voz: archivo propio, guardado solo en este navegador ----------
function avisoMia(msg, error = false) {
  $("estadoMia").textContent = msg;
  $("estadoMia").classList.toggle("error", error);
}
function pintarMia(hay) {
  const opcion = $("voz").querySelector("[value=mia]");
  if (hay && !opcion) $("voz").prepend(new Option("Mi voz", "mia"));
  if (!hay && opcion) {
    const elegida = opcion.selected;
    opcion.remove();
    if (elegida) $("voz").selectedIndex = 0;
  }
  $("borrarMia").hidden = !hay;
}
function elegirVoz(valor) {
  $("voz").value = valor;
  $("voz").dispatchEvent(new Event("input")); // guarda la elección y descarta el audio anterior
}
function soltarMotorVoz() { // el motor conserva en memoria la voz anterior
  if (motorTipo !== "voz") return;
  motor.terminate();
  motor = motorTipo = null;
}
(async () => {
  const hay = !!await (await caches.open("mi-voz")).match("mi-voz.onnx");
  const elegida = localStorage.getItem("tv2-voz") === "mia";
  pintarMia(hay);
  if (elegida && hay) $("voz").value = "mia";
  if (elegida && !hay) {
    $("ajusteMia").open = true;
    avisoMia("El navegador borró tu voz guardada. Vuelve a cargarla.", true);
  }
})().catch(console.error);

$("cargarMia").onclick = () => $("archivoMia").click();
$("archivoMia").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (!/\.onnx$/i.test(f.name) || f.size < 1e7) {
    return avisoMia(`«${f.name}» no es el archivo de la voz. Elige mi-voz.onnx, el que pesa unos 64 MB.`, true);
  }
  for (const id of ["cargarMia", "borrarMia", "generar"]) $(id).disabled = true;
  avisoMia("Guardando tu voz…");
  try {
    navigator.storage?.persist?.().catch(() => {}); // pide que el navegador no la borre
    await (await caches.open("mi-voz")).put("mi-voz.onnx", new Response(f));
    soltarMotorVoz();
    pintarMia(true);
    elegirVoz("mia");
    avisoMia("Listo: «Mi voz» quedó elegida. Escribe algo y toca Escuchar.");
  } catch (err) {
    console.error(err);
    avisoMia("No se pudo guardar tu voz. Revisa que el teléfono tenga espacio libre.", true);
  } finally {
    for (const id of ["cargarMia", "borrarMia", "generar"]) $(id).disabled = false;
  }
};
$("borrarMia").onclick = async () => {
  await caches.delete("mi-voz");
  soltarMotorVoz();
  pintarMia(false);
  elegirVoz($("voz").value);
  avisoMia("Se quitó tu voz de este teléfono.");
};

$("generar").onclick = async () => {
  const texto = $("texto").value.trim();
  if (!texto) { estado("Escribe algo primero.", true); $("texto").focus(); return; }
  descartar();
  for (const id of ["generar", "cargarMia", "borrarMia", ...campos]) $(id).disabled = true;
  estado("Generando audio…");
  try {
    const mp3 = await despierto(() => pedir("voz",
      { texto, voz: $("voz").value, lentitud: Number($("velocidad").value) }, estado, "Generando audio…"));
    const hora = new Date().toLocaleString("sv-SE").replace(" ", "_").replaceAll(":", "-");
    archivo = new File([mp3], `audio_${hora}.mp3`, { type: "audio/mpeg" });
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(archivo);
    $("audio").src = url;
    $("resultado").hidden = false;
    estado("");
    $("audio").play().catch(() => estado("Audio listo: pulsa reproducir."));
  } catch (e) {
    estado(e.message, true);
  } finally {
    for (const id of ["generar", "cargarMia", "borrarMia", ...campos]) $(id).disabled = false;
  }
};

function descargar() {
  const a = document.createElement("a");
  a.href = url;
  a.download = archivo.name;
  a.click();
}
$("descargar").onclick = descargar;

// WhatsApp no permite adjuntar archivos desde un enlace (wa.me solo lleva texto).
// Se usa el menú Compartir del sistema; si no existe, se descarga y se abre WhatsApp Web.
function porWhatsAppWeb() {
  descargar();
  if (matchMedia("(pointer: coarse)").matches) { // teléfono
    estado(`Se descargó ${archivo.name}. Adjúntalo desde WhatsApp.`);
    return;
  }
  window.open("https://web.whatsapp.com/", "_blank", "noopener");
  estado(`Se descargó ${archivo.name}. Arrástralo al chat en WhatsApp Web.`);
}

$("whatsapp").onclick = async () => {
  $("audio").pause();
  if (!navigator.canShare?.({ files: [archivo] })) return porWhatsAppWeb();
  try {
    await navigator.share({ files: [archivo] });
  } catch (e) {
    if (e.name !== "AbortError") porWhatsAppWeb();
  }
};

// ---------- Audio a texto ----------
let grabador = null, reloj = null, audioOrigen = null, urlOrigen = null;

function estadoTexto(msg, error = false) {
  $("estadoTexto").textContent = msg;
  $("estadoTexto").classList.toggle("error", error);
}

function modo(aTexto) {
  if (grabador) return; // no cambiar de pestaña a mitad de una grabación
  $("panelVoz").hidden = aTexto;
  $("panelTexto").hidden = !aTexto;
  $("modoVoz").setAttribute("aria-pressed", !aTexto);
  $("modoTexto").setAttribute("aria-pressed", aTexto);
  $("audio").pause();
  $("original").pause();
}
$("modoVoz").onclick = () => modo(false);
$("modoTexto").onclick = () => modo(true);

const TELEFONO = /Android|iPhone|iPad|iPod/.test(navigator.userAgent)
  || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPad se presenta como Mac

// Si el teléfono cierra la página por falta de memoria, la marca queda puesta y al volver
// se usa el modelo mínimo. Salir a propósito sí avisa (pagehide) y la borra.
const MARCA = "tv2-transcribiendo";
addEventListener("pagehide", () => localStorage.removeItem(MARCA));
if (localStorage.getItem(MARCA)) {
  localStorage.removeItem(MARCA);
  localStorage.setItem("tv2-minimo", "1");
  modo(true);
  estadoTexto("El teléfono cerró la página por falta de memoria. Desde ahora se usará un modelo más liviano: graba de nuevo.", true);
}

const HZ = 16000; // lo que espera Whisper

async function decodificar(blob) {
  let audio;
  try {
    audio = await new OfflineAudioContext(1, 1, HZ).decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error("Este navegador no pudo leer ese formato de audio.");
  }
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const canal = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += canal[i] / audio.numberOfChannels;
  }
  return mono;
}

// Whisper procesa hasta 30 s por vez: se corta en el momento más silencioso y se saltan los silencios.
function cortar(pcm) {
  const trozos = [], marco = HZ / 10;
  const energia = (a, b) => {
    let e = 0;
    for (let i = a; i < b; i++) e += pcm[i] * pcm[i];
    return e / (b - a);
  };
  for (let ini = 0, fin; ini < pcm.length; ini = fin) {
    fin = Math.min(ini + 30 * HZ, pcm.length);
    if (fin < pcm.length) {
      let menor = Infinity, mejor = fin;
      for (let p = ini + 22 * HZ; p + marco <= ini + 30 * HZ; p += marco) {
        const e = energia(p, p + marco);
        if (e < menor) { menor = e; mejor = p + marco / 2; }
      }
      fin = mejor;
    }
    let pico = 0; // una palabra suelta en un trozo largo también cuenta
    for (let p = ini; p < fin; p += marco) pico = Math.max(pico, energia(p, Math.min(p + marco, fin)));
    if (Math.sqrt(pico) > 0.006) trozos.push(pcm.slice(ini, fin));
  }
  return trozos;
}

// ---------- Groq (opcional): modelo grande por internet, con la clave de quien usa la app ----------
const claveGroq = () => localStorage.getItem("tv2-groq") || "";
const usarGroq = () => !!claveGroq() && $("motorTexto").value === "groq";

function pintarGroq() {
  $("elegirMotor").hidden = $("borrarGroq").hidden = !claveGroq();
  $("claveGroq").placeholder = claveGroq() ? "Clave guardada" : "gsk_…";
}
$("motorTexto").value = localStorage.getItem("tv2-motor") || "groq";
$("motorTexto").onchange = () => localStorage.setItem("tv2-motor", $("motorTexto").value);
$("formGroq").onsubmit = async e => {
  e.preventDefault();
  const clave = $("claveGroq").value.trim();
  const aviso = (m, error = false) => {
    $("estadoGroq").textContent = m;
    $("estadoGroq").classList.toggle("error", error);
  };
  if (!clave) return aviso("Pega la clave primero.", true);
  aviso("Comprobando…");
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: "Bearer " + clave } });
    if (r.status === 401) return aviso("Groq no reconoce esa clave. Cópiala de nuevo completa.", true);
    if (!r.ok) return aviso(`Groq no pudo comprobar la clave (${r.status}). Inténtalo en un rato.`, true);
  } catch {
    return aviso("No se pudo comprobar la clave. Revisa tu conexión.", true);
  }
  localStorage.setItem("tv2-groq", clave);
  localStorage.setItem("tv2-motor", $("motorTexto").value = "groq");
  $("claveGroq").value = "";
  pintarGroq();
  aviso("Listo: desde ahora se transcribe con Groq.");
};
$("borrarGroq").onclick = () => {
  localStorage.removeItem("tv2-groq");
  pintarGroq();
  $("estadoGroq").textContent = "Clave borrada. Se transcribe en el teléfono.";
};
pintarGroq();

async function transcribirGroq(blob) {
  if (blob.size > 25e6) throw new Error("Groq acepta hasta 25 MB. Usa un audio más corto o elige «Este teléfono».");
  // Groq decide el formato por la extensión y no conoce .opus, la de los audios de WhatsApp (son ogg).
  const deTipo = /mp4|m4a|aac/.test(blob.type) ? "m4a" : /ogg|opus/.test(blob.type) ? "ogg" : /webm/.test(blob.type) ? "webm" : "";
  const ext = (blob.name?.split(".").pop().toLowerCase() || deTipo || "m4a").replace("opus", "ogg");
  const datos = new FormData();
  datos.append("file", blob, "audio." + ext);
  datos.append("model", "whisper-large-v3");
  datos.append("language", "es");
  datos.append("temperature", "0");
  let r;
  try {
    r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions",
      { method: "POST", headers: { Authorization: "Bearer " + claveGroq() }, body: datos });
  } catch {
    throw new Error("No se pudo conectar con Groq. Revisa tu conexión o elige «Este teléfono».");
  }
  if (r.status === 401) throw new Error("Groq ya no acepta la clave. Guarda una nueva más abajo.");
  if (r.status === 429) throw new Error("Se llegó al límite gratis de Groq. Espera un rato o elige «Este teléfono».");
  if (!r.ok) throw new Error(`Groq no pudo transcribir este audio (${r.status}).`);
  return (await r.json()).text.trim();
}

async function transcribirTelefono(trozos) {
  localStorage.setItem(MARCA, "1");
  return despierto(() => pedir("texto",
    { trozos, telefono: TELEFONO, minimo: !!localStorage.getItem("tv2-minimo") }, estadoTexto, "Pasando a texto…"));
}

async function transcribir(blob) {
  audioOrigen = blob;
  if (urlOrigen) URL.revokeObjectURL(urlOrigen);
  urlOrigen = URL.createObjectURL(blob);
  $("original").src = urlOrigen;
  $("original").hidden = false;
  $("resultadoTexto").hidden = true;
  $("reintentar").hidden = true;
  $("grabar").disabled = $("elegir").disabled = true;
  estadoTexto("Preparando…");
  try {
    const groq = usarGroq();
    let trozos = null;
    try { trozos = cortar(await decodificar(blob)); } catch (e) { if (!groq) throw e; } // Groq lee más formatos
    let texto = "";
    if (groq && trozos?.length !== 0) { // en silencio Whisper inventa frases: no se envía
      estadoTexto("Pasando a texto con Groq…");
      texto = await transcribirGroq(blob);
    } else if (trozos?.length) texto = await transcribirTelefono(trozos);
    if (!texto) throw new Error("No se escuchó ninguna voz en el audio.");
    $("transcrito").value = texto;
    $("resultadoTexto").hidden = false;
    estadoTexto("Listo. Puedes corregir el texto antes de enviarlo.");
  } catch (e) {
    estadoTexto(e.message, true);
    $("reintentar").hidden = false; // la grabación no se pierde
  } finally {
    localStorage.removeItem(MARCA);
    $("grabar").disabled = $("elegir").disabled = false;
  }
}
$("reintentar").onclick = () => transcribir(audioOrigen);

$("grabar").onclick = async () => {
  if (grabador) { grabador.stop(); return; }
  $("original").pause();
  $("grabar").disabled = $("elegir").disabled = true;
  let microfono;
  try {
    microfono = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    $("elegir").disabled = false;
    estadoTexto(e.name === "NotFoundError" ? "No se encontró un micrófono."
      : "No se pudo usar el micrófono. Revisa el permiso en el navegador.", true);
    return;
  } finally {
    $("grabar").disabled = false;
  }
  const trozos = [];
  grabador = new MediaRecorder(microfono);
  grabador.ondataavailable = e => trozos.push(e.data);
  grabador.onstop = () => {
    clearInterval(reloj);
    microfono.getTracks().forEach(t => t.stop());
    const tipo = grabador.mimeType;
    grabador = null;
    $("grabar").textContent = "Grabar";
    $("grabar").classList.remove("grabando");
    transcribir(new Blob(trozos, { type: tipo }));
  };
  grabador.start();
  const inicio = Date.now();
  const mostrar = () => {
    const s = Math.floor((Date.now() - inicio) / 1000);
    $("grabar").textContent = `Detener (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`;
  };
  mostrar();
  reloj = setInterval(mostrar, 500);
  $("grabar").classList.add("grabando");
  $("resultadoTexto").hidden = $("original").hidden = $("reintentar").hidden = true;
  estadoTexto("Grabando…");
};

$("elegir").onclick = () => $("archivoAudio").click();
$("archivoAudio").onchange = e => {
  const f = e.target.files[0];
  e.target.value = ""; // permite volver a elegir el mismo archivo
  if (f) transcribir(f);
};

$("copiar").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("transcrito").value);
    estadoTexto("Texto copiado.");
  } catch {
    $("transcrito").select();
    estadoTexto("No se pudo copiar solo: pulsa Ctrl+C.", true);
  }
};
// El texto sí cabe en un enlace: WhatsApp pregunta a qué contacto enviarlo.
$("whatsappTexto").onclick = () =>
  window.open("https://wa.me/?text=" + encodeURIComponent($("transcrito").value), "_blank", "noopener");
