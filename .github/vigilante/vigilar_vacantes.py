"""Vigila las vacantes de admisión del Instituto San Martín (Maristas, Curicó).

Lo corre GitHub Actions (.github/workflows/vigilar-vacantes.yml) cada 3 horas.
Lee la sección «VACANTES DISPONIBLES» de la página de Admisión, la compara con
lo último guardado en Firestore (documento vigilantes/vacantes-ism, el mismo
que muestra cvargas.org/vacantes) y, si cambió, manda un correo a la lista de
ese documento.

Variables de entorno (secretos del repositorio):
  FIREBASE_CUENTA_SERVICIO  JSON de una cuenta de servicio del proyecto fierro-y-veta
  GMAIL_USUARIO             la cuenta de Gmail que envía
  GMAIL_CLAVE_APP           su contraseña de aplicación (no la contraseña normal)
  PROBAR=1                  manda un correo de prueba aunque no haya cambios
"""

import html
import json
import os
import re
import smtplib
import sys
from datetime import datetime, timezone
from email.message import EmailMessage

import requests
from google.cloud import firestore
from google.oauth2 import service_account

URL = "https://www.ism.maristas.cl/colegio/admision"
DOC = ("vigilantes", "vacantes-ism")
HISTORIAL_MAX = 30


def leer_vacantes():
    """Devuelve (texto completo, [cursos]) o (None, []) si la sección no está."""
    r = requests.get(URL, timeout=60, headers={"User-Agent": "Mozilla/5.0 (vigilante de vacantes)"})
    r.raise_for_status()
    r.encoding = r.apparent_encoding or "utf-8"
    m = re.search(r"VACANTES DISPONIBLES.*?(?=<b>\s*b\.)", r.text, re.S)
    if not m:
        return None, []
    t = re.sub(r"\s+", " ", m.group(0))
    t = re.sub(r"<li[^>]*>", "\n- ", t)
    t = re.sub(r"<br\s*/?>", "\n", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = html.unescape(t).replace("\xa0", " ")
    lineas = [re.sub(r"\s+", " ", x).strip() for x in t.split("\n")]
    lineas = [x for x in lineas if x]
    cursos = [x[2:] for x in lineas if x.startswith("- ")]
    return "\n".join(lineas), cursos


def conectar():
    info = json.loads(os.environ["FIREBASE_CUENTA_SERVICIO"])
    cred = service_account.Credentials.from_service_account_info(info)
    return firestore.Client(project=info["project_id"], credentials=cred)


def enviar(correos, asunto, texto, html_cuerpo):
    if not correos:
        print("No hay correos en la lista: no se envía nada.")
        return
    usuario = os.environ["GMAIL_USUARIO"]
    msg = EmailMessage()
    msg["Subject"] = asunto
    msg["From"] = f"Vigilante de vacantes <{usuario}>"
    msg["To"] = usuario
    msg["Bcc"] = ", ".join(correos)  # nadie ve los correos de los demás
    msg.set_content(texto)
    msg.add_alternative(html_cuerpo, subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
        s.login(usuario, os.environ["GMAIL_CLAVE_APP"])
        s.send_message(msg)
    print(f"Correo enviado a {len(correos)} destinatario(s).")


def cuerpo(titulo, cursos_antes, cursos_ahora, nota=""):
    li = lambda xs: "".join(f"<li>{html.escape(x)}</li>" for x in xs) or "<li>(nada)</li>"
    antes = f"<p style='color:#777'>Antes:</p><ul style='color:#777'>{li(cursos_antes)}</ul>" if cursos_antes else ""
    h = f"""<div style="font-family:Arial,sans-serif;font-size:15px;color:#222">
<h2 style="margin:0 0 8px">{html.escape(titulo)}</h2>
{f"<p>{html.escape(nota)}</p>" if nota else ""}
<p><b>Ahora:</b></p><ul>{li(cursos_ahora)}</ul>
{antes}
<p><a href="{URL}">Abrir la página de Admisión</a></p>
<p style="color:#999;font-size:12px">Aviso automático de cvargas.org/vacantes</p>
</div>"""
    t = f"{titulo}\n\n{nota + chr(10) * 2 if nota else ''}Ahora:\n" + "\n".join(f"- {x}" for x in cursos_ahora)
    if cursos_antes:
        t += "\n\nAntes:\n" + "\n".join(f"- {x}" for x in cursos_antes)
    return t + f"\n\n{URL}\n", h


def main():
    probar = os.environ.get("PROBAR") == "1"
    faltan = [v for v in ("FIREBASE_CUENTA_SERVICIO", "GMAIL_USUARIO", "GMAIL_CLAVE_APP") if not os.environ.get(v)]
    if faltan:
        # sin fallar: que GitHub no mande avisos de error mientras se configura
        print("Falta configurar los secretos:", ", ".join(faltan), "(ver el README). No se revisa nada.")
        return 0
    db = conectar()
    ref = db.collection(DOC[0]).document(DOC[1])
    snap = ref.get()
    datos = snap.to_dict() if snap.exists else {}
    correos = [c for c in datos.get("correos", []) if c]
    ahora = datetime.now(timezone.utc)

    try:
        texto, cursos = leer_vacantes()
    except Exception as e:  # sin red o la página caída: se anota y se intenta en 3 horas
        ref.set({"revisado": ahora, "error": f"No se pudo leer la página: {e}"}, merge=True)
        print("Error al leer:", e)
        return 0

    if probar:
        t, h = cuerpo("Prueba del vigilante de vacantes", [], cursos,
                      "Así llegará el aviso cuando cambien las vacantes. Estas son las de hoy.")
        enviar(correos, "Prueba: vigilante de vacantes ISM", t, h)

    anterior = datos.get("estado")
    if texto is None:
        texto, cursos = "SIN_SECCION", []
    cambio = anterior is not None and anterior != texto
    act = {"revisado": ahora, "error": firestore.DELETE_FIELD, "estado": texto, "cursos": cursos}

    if anterior is None:
        print("Estado inicial guardado:", cursos)
        act["cambiado"] = ahora
    elif cambio:
        print("CAMBIO:", datos.get("cursos"), "->", cursos)
        act["cambiado"] = ahora
        hist = list(datos.get("historial", []))
        hist.insert(0, {"cuando": ahora, "antes": datos.get("cursos", []), "ahora": cursos})
        act["historial"] = hist[:HISTORIAL_MAX]
        if texto == "SIN_SECCION":
            t, h = cuerpo("La página de Admisión cambió", datos.get("cursos", []), [],
                          "Ya no aparece la sección de vacantes. Conviene revisarla a mano.")
            enviar(correos, "Vacantes ISM: la página cambió", t, h)
        else:
            t, h = cuerpo("Cambiaron las vacantes del Instituto San Martín", datos.get("cursos", []), cursos)
            enviar(correos, "Cambiaron las vacantes del ISM", t, h)
    else:
        print("Sin cambios:", cursos)

    ref.set(act, merge=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
