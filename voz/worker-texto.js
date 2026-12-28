// Audio → texto con Whisper (transformers.js), dentro del navegador.
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.0";

// Motor sin las partes de GPU: medido, usa ~660 MB contra ~2 GB de la variante con GPU,
// que en iPhone hacía que el navegador cerrara la página. Es la versión que pide transformers 4.3.0.
const MOTOR_LIVIANO = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded";
let modelo = "onnx-community/whisper-base";
let asr = null, conGPU = false;

async function cargar(gpu) {
  let fp16 = false;
  if (gpu) try { fp16 = (await navigator.gpu.requestAdapter()).features.has("shader-f16"); } catch { gpu = false; }
  const archivos = {};
  asr = await pipeline("automatic-speech-recognition", modelo, {
    device: gpu ? "webgpu" : "wasm",
    dtype: gpu ? { encoder_model: fp16 ? "fp16" : "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: (p) => {
      if (p.status !== "progress" || !p.total) return;
      archivos[p.file] = p;
      const suma = (c) => Object.values(archivos).reduce((a, f) => a + f[c], 0);
      postMessage({ tipo: "descarga", fraccion: suma("loaded") / suma("total"), mb: Math.round(suma("total") / 1e6) });
    },
  });
  conGPU = gpu;
}

// Frases que Whisper inventa cuando hay silencio o ruido
const INVENTADO = /amara\.org|subt[ií]tulos (realizados )?por/i;

async function transcribir({ trozos, telefono, minimo }) {
  if (!asr) {
    if (minimo) modelo = "onnx-community/whisper-tiny";
    if (telefono) env.backends.onnx.wasm.wasmPaths = { mjs: MOTOR_LIVIANO + ".mjs", wasm: MOTOR_LIVIANO + ".wasm" };
    const gpu = !telefono && !!navigator.gpu;
    try { await cargar(gpu); } catch (e) { if (!gpu) throw e; await cargar(false); }
  }
  const textos = [];
  for (let n = 0; n < trozos.length; n++) {
    postMessage({ tipo: "avance", hecho: n, total: trozos.length });
    const pedir = () => asr(trozos[n], { language: "spanish", task: "transcribe" });
    let r;
    try {
      r = await pedir();
    } catch (e) {
      if (!conGPU) throw e;
      await cargar(false); // la GPU del equipo falló: seguir con el procesador
      r = await pedir();
    }
    const t = r.text.trim();
    if (t && !INVENTADO.test(t)) textos.push(t);
  }
  return textos.join(" ");
}

onmessage = async ({ data }) => {
  try {
    postMessage({ tipo: "listo", valor: await transcribir(data) });
  } catch (e) {
    console.error(e);
    postMessage({ tipo: "error", mensaje: e?.message || String(e) });
  }
};
