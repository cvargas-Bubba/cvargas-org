/* Panel del vigilante de vacantes del Instituto San Martín (Curicó).

   Todo vive en un documento de Firestore, vigilantes/vacantes-ism:
   - `correos`: la lista a la que avisa. Es lo único que se edita desde acá.
   - `cursos`, `revisado`, `cambiado`, `historial`, `error`: los escribe el
     vigilante (.github/vigilante/vigilar_vacantes.py), que corre en GitHub
     Actions cada 3 horas con una cuenta de servicio.

   Las reglas de Firestore dejan leer y escribir ese documento solo al dueño
   del sitio: entrar con otra cuenta no muestra los correos. */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fecha = (t) => {
    if (!t) return "—";
    const d = t.toDate ? t.toDate() : new Date(t);
    return d.toLocaleString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };
  const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  let doc = null;      // referencia al documento
  let correos = [];    // lo último leído
  let soltar = null;   // cancela la escucha al salir

  function pintar(d) {
    d = d || {};
    const cursos = d.cursos || [];
    $("cursos").innerHTML = cursos.length ? cursos.map((c) => {
      const m = c.match(/^(.*?):?\s*(\d+)\s*vacantes?$/i);
      return m
        ? `<li class="tarj"><span class="tarj-n">${esc(m[1])}</span><span class="tarj-v mono">${esc(m[2])}</span><span class="tarj-d">vacantes</span></li>`
        : `<li class="tarj"><span class="tarj-n">${esc(c)}</span></li>`;
    }).join("") : `<li class="tarj vacio">${d.estado === "SIN_SECCION"
        ? "La página ya no muestra la sección de vacantes."
        : "Todavía no hay una revisión. La primera llega en la próxima vuelta del vigilante."}</li>`;

    $("revision").innerHTML = d.revisado
      ? `Última revisión: ${esc(fecha(d.revisado))} · último cambio: ${esc(fecha(d.cambiado))}`
      : "";
    $("error").hidden = !d.error;
    $("error").textContent = d.error || "";

    correos = (d.correos || []).slice();
    $("correos").innerHTML = correos.length ? correos.map((c, i) => `
      <li><span>${esc(c)}</span><button class="enlace" data-quitar="${i}">Quitar</button></li>`).join("")
      : `<li class="vacio">Nadie todavía: agrega al menos un correo para recibir los avisos.</li>`;

    const h = d.historial || [];
    $("historial").querySelector("tbody").innerHTML = h.length ? h.map((x) => `
      <tr>
        <td class="mono">${esc(fecha(x.cuando))}</td>
        <td>${esc((x.antes || []).join(" · ") || "—")}</td>
        <td>${esc((x.ahora || []).join(" · ") || "sin sección")}</td>
      </tr>`).join("") : `<tr><td colspan="3" class="vacio">Sin cambios desde que empezó a vigilar.</td></tr>`;
  }

  async function guardarCorreos(lista, mensaje) {
    $("guardado").textContent = "Guardando…";
    try {
      await doc.set({ correos: lista }, { merge: true });
      $("guardado").textContent = mensaje;
    } catch (e) {
      $("guardado").textContent = "No se pudo guardar: " + (e && e.message ? e.message : e);
    }
  }

  function escuchar() {
    doc = firebase.firestore().collection("vigilantes").doc("vacantes-ism");
    soltar = doc.onSnapshot((s) => {
      $("estado").hidden = true;
      $("panel").hidden = false;
      pintar(s.exists ? s.data() : {});
    }, (e) => {
      $("panel").hidden = true;
      $("estado").hidden = false;
      $("estado").textContent = /permission/i.test(String(e && e.message))
        ? "Esta cuenta no puede leer el vigilante (revisa las reglas de Firestore)."
        : "No se pudo leer el vigilante. " + (e && e.message ? e.message : "");
    });
  }

  /* ---------- sesión (igual que el panel de visitas) ---------- */
  const verAcceso = (v) => { $("acceso").hidden = !v; if (v) $("acCorreo").focus(); };
  function aviso(t, ok) {
    const p = $("accesoAviso");
    p.hidden = !t; p.textContent = t || "";
    p.classList.toggle("ok", !!ok);
  }

  function conectar() {
    $("formCorreo").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const c = $("nuevoCorreo").value.trim().toLowerCase();
      if (!CORREO.test(c)) { $("guardado").textContent = "Ese correo no parece válido."; return; }
      if (correos.includes(c)) { $("guardado").textContent = "Ese correo ya está en la lista."; return; }
      $("nuevoCorreo").value = "";
      guardarCorreos(correos.concat(c), "Agregado " + c + ".");
    });
    $("correos").addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-quitar]");
      if (!b) return;
      const c = correos[+b.dataset.quitar];
      if (!confirm("¿Quitar " + c + " de la lista?")) return;
      guardarCorreos(correos.filter((x) => x !== c), "Quitado " + c + ".");
    });

    $("accesoForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const correo = $("acCorreo").value.trim(), clave = $("acClave").value;
      if (!correo || !clave) return aviso("Escribe tu correo y tu contraseña.");
      $("acEntrar").disabled = true; aviso("");
      const r = await MQ.nube.entrar(correo, clave);
      $("acEntrar").disabled = false;
      if (!r.ok) return aviso(r.error);
      $("acClave").value = "";
    });
    $("acOlvide").addEventListener("click", async () => {
      const correo = $("acCorreo").value.trim();
      if (!correo) return aviso("Escribe tu correo y vuelve a tocar acá.");
      const r = await MQ.nube.recuperar(correo);
      aviso(r.ok ? "Te mandamos un correo para cambiar la contraseña." : r.error, r.ok);
    });
    $("btnSesion").addEventListener("click", async () => {
      if (MQ.nube.usuario()) {
        if (!confirm("¿Salir de la sesión?")) return;
        await MQ.nube.salir();
        return;
      }
      verAcceso(true);
    });
  }

  conectar();
  MQ.nube.iniciar((u, err) => {
    if (err) { $("estado").textContent = "No se pudo conectar con la nube."; return; }
    $("sesionQuien").hidden = !u;
    $("sesionQuien").textContent = u ? u.email : "";
    $("btnSesion").textContent = u ? "Salir" : "Entrar";
    if (soltar) { soltar(); soltar = null; }
    if (!u || !MQ.nube.esDueno()) {
      $("panel").hidden = true;
      $("estado").hidden = false;
      $("estado").textContent = u ? "Esta cuenta no puede ver el vigilante." : "Entra con tu cuenta para ver el vigilante.";
      verAcceso(true);
      if (u) { aviso("La cuenta " + u.email + " no tiene acceso."); MQ.nube.salir(); }
      return;
    }
    verAcceso(false);
    escuchar();
  });
})();
