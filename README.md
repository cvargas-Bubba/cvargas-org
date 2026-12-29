# cvargas.org

Un dominio, un repositorio, varias aplicaciones. La raíz es un **índice**: las
tarjetas de cada módulo y el ingreso. Sitio estático, sin framework ni build.

## Estructura

| Carpeta | Dirección | Qué es |
|---|---|---|
| `/` | cvargas.org | el índice de aplicaciones |
| `fierro-y-veta/` | cvargas.org/fierro-y-veta | la página del taller de muebles |
| `muebles/` | cvargas.org/muebles | el cotizador de muebles (privado) |
| `dxf-kml/` | cvargas.org/dxf-kml | conversor de planos DXF a KML |
| `aridos/` | cvargas.org/aridos | prototipo de venta de áridos |
| `cuentas/` | cvargas.org/cuentas | ingresos, gastos y metas de ahorro |
| `voz/` | cvargas.org/voz | texto a audio y audio a texto |
| `visitas/` | cvargas.org/visitas | el registro de uso (privado) |
| `marca/` | | el logo, compartido por todo el sitio |

Las rutas distinguen mayúsculas: `cvargas.org/muebles` funciona y
`cvargas.org/Muebles` no. Por eso van en minúscula.

Un módulo nuevo es una carpeta más con su `index.html` y una entrada en la
lista `MODULOS` de [`indice.js`](indice.js). Un solo repositorio, un solo
certificado y un solo despliegue; la contra es que un cambio en cualquier
módulo reconstruye el sitio entero.

`dxf-kml/`, `aridos/` y `cuentas/` son **copias** de sus repositorios
([conversor-dxf-kml](https://github.com/cvargas-Bubba/conversor-dxf-kml),
[patio-de-aridos](https://github.com/cvargas-Bubba/patio-de-aridos),
[cuentas-claras](https://github.com/cvargas-Bubba/cuentas-claras)): se
trajeron tal cual para que vivan en este dominio. Si se edita el repositorio
original, hay que volver a copiar los archivos; lo que manda en cvargas.org es
la copia de acá.

`cuentas/` es una app instalable: además del `index.html` trae su
`manifest.webmanifest`, su `sw.js` y sus íconos. Todas sus rutas internas son
relativas, así que funciona desde cualquier carpeta sin tocarle nada, y su
service worker solo manda dentro de `/cuentas/`.

**Cuentas claras tiene su propia cuenta**, en el proyecto de Firebase
`cuentas-claras-a1f9a`, distinta de la del cotizador: entrar en cvargas.org no
abre esa sesión y viceversa. Para que su ingreso funcionara desde acá hubo que
agregar `cvargas.org` a los dominios autorizados de **ese** proyecto también.

## El ingreso

La sesión es de **todo el dominio**: se entra una vez en el índice —o en el
cotizador— y vale para las dos partes. Las aplicaciones marcadas con
`privada: true` en `indice.js` aparecen con candado mientras no haya sesión.

La cuenta y la base de datos están en Firebase, en el proyecto
`fierro-y-veta`. La configuración va escrita en
[`muebles/nube.js`](muebles/nube.js), a la vista: son datos públicos. Lo que
cuida los datos son las reglas de Firestore —cada usuario lee y escribe solo lo
suyo— y la contraseña. Los usuarios se crean a mano en la consola de Firebase,
en Authentication → Users: el registro desde fuera está desactivado.

## El registro de visitas

Cada `index.html` termina con una línea:

```html
<script src="../registro.js?v=20261102c" data-app="muebles"></script>
```

Eso anota una línea en la colección `visitas` de Firestore cada vez que se
abre la app: qué app, cuándo, un identificador al azar guardado en el
navegador del visitante, el idioma, el tamaño de pantalla y de dónde venía el
enlace. **No se guardan direcciones IP ni nada que identifique a la persona.**
El identificador sirve para distinguir diez visitas de alguien de una visita de
diez personas, nada más.

Escribe por la API web de Firestore, sin cargar el SDK, para que pese poco y
funcione también en las apps que no usan Firebase.

Las reglas dejan **crear** esas líneas a cualquiera —si no, no se podrían
registrar las visitas anónimas— pero **leerlas solo a tu correo**, y validan la
forma del documento para que no sirva como buzón de basura. No se pueden
modificar ni borrar desde fuera.

El panel está en `visitas/`, es una tarjeta privada del índice, y resume por
app, por día y en detalle las últimas doscientas.

## El vigilante de vacantes

`vacantes/` es una tarjeta privada que vigila las vacantes de admisión del
Instituto San Martín (Curicó): cada 3 horas GitHub Actions lee la sección
«Vacantes disponibles» de <https://www.ism.maristas.cl/colegio/admision> y, si
cambió, manda un correo a cada dirección de la lista (en copia oculta).

| Pieza | Qué hace |
|---|---|
| `.github/workflows/vigilar-vacantes.yml` | la programación (cada 3 h, a los :17, hora UTC) y el botón para correrlo a mano |
| `.github/vigilante/vigilar_vacantes.py` | lee la página, compara, avisa y guarda |
| `vacantes/` | el panel: vacantes de hoy, la lista de correos y los cambios detectados |

Todo se guarda en un documento de Firestore, `vigilantes/vacantes-ism`. La
lista de correos se edita solo desde el panel; el resto lo escribe el vigilante.

**No depende de que el PC esté prendido.** Corre en los servidores de GitHub.

### Lo que hay que configurar una vez

1. **Reglas de Firestore** (consola de Firebase, proyecto `fierro-y-veta`,
   Firestore → Reglas). Dentro de `match /databases/{database}/documents { … }`
   agregar:

   ```
   match /vigilantes/{doc} {
     allow read, write: if request.auth != null
       && request.auth.token.email == "cavargasm.cuentas@gmail.com";
   }
   ```

2. **Cuenta de servicio**, para que GitHub lea y escriba ese documento:
   Configuración del proyecto → Cuentas de servicio → *Generar nueva clave
   privada*. Baja un JSON: va entero en el secreto `FIREBASE_CUENTA_SERVICIO`.
   Después borrar el archivo descargado.

3. **Gmail que envía**: en <https://myaccount.google.com/apppasswords> crear una
   contraseña de aplicación (pide tener verificación en dos pasos). El correo
   va en `GMAIL_USUARIO` y esa contraseña de 16 letras en `GMAIL_CLAVE_APP`.

Los tres secretos van en GitHub → el repositorio → Settings → Secrets and
variables → Actions → *New repository secret*. Mientras falte alguno, el
vigilante no hace nada y no marca error.

### Probarlo

Agregar los correos en cvargas.org/vacantes y en GitHub → Actions → *Vigilar
vacantes ISM* → *Run workflow*, marcando «Mandar un correo de prueba». La
primera vuelta solo guarda las vacantes de ese momento; desde ahí avisa cuando
cambien.

GitHub apaga las tareas programadas de un repositorio público tras 60 días sin
cambios: el último paso del flujo la vuelve a habilitar en cada vuelta para que
eso no pase.

## Texto a Voz

`voz/` convierte texto en un MP3 y audio en texto, **dentro del navegador**: lo que
se escribe o se graba no se envía a ningún servidor, salvo que se active Groq. La tarjeta es privada en el
índice, pero la dirección funciona sin sesión.

- Voz: [Piper](https://huggingface.co/rhasspy/piper-voices) con onnxruntime-web,
  piper-phonemize (espeak-ng) y lamejs, en `worker-voz.js`. La voz argentina deriva
  de [OpenSLR 61](https://www.openslr.org/61/) (CC BY-SA 4.0). No hay voz chilena.
- Transcripción: Whisper base con transformers.js, en `worker-texto.js`.
- Opcional: con una clave propia de Groq se transcribe con Whisper large-v3 (plan gratis:
  100 pedidos y 2 horas de audio al día). La clave queda en el navegador (`tv2-groq`), nunca
  en el repositorio, y en ese modo el audio sí se envía a Groq.
- Las librerías vienen de jsDelivr y los modelos de Hugging Face; quedan guardados
  en el navegador después de la primera descarga.
- «Mi voz»: la persona elige en su teléfono el `mi-voz.onnx` que deja el cuaderno en su Drive;
  se guarda en la caché `mi-voz` de ese navegador. **El archivo nunca va al repo**: es público y
  serviría para imitar su voz.
- `voz/grabar/` (sin enlace desde la app) graba `frases.txt` una por una y arma un .zip para
  entrenar una voz propia de Piper. Las grabaciones quedan en el teléfono; **no se suben al
  repositorio, que es público**.
- Al editar un worker hay que subir su versión en `app.js`, y la de `app.js` en
  `index.html`.

## La página del taller

**Todo su contenido se edita en [`fierro-y-veta/datos.js`](fierro-y-veta/datos.js)**:
nombre, textos, teléfono, trabajos y herramientas. Lo demás se arma solo.

### Poner el WhatsApp

El teléfono va en formato internacional, sin `+` ni espacios:

```js
telefono: "56912345678",
```

Mientras esté vacío **los botones de WhatsApp no aparecen**, a propósito: es
preferible a publicar un enlace que no lleva a ninguna parte.

### Agregar fotos de trabajos

1. Copia las fotos a `fierro-y-veta/fotos/`.
2. En `datos.js`, escribe el nombre del archivo en la entrada correspondiente:

```js
{ foto: "fotos/meson-cocina.jpg", titulo: "Mesón de cocina", detalle: "Madera maciza de 2\", 2,4 m" },
```

Un trabajo sin foto, o cuya foto no cargue, muestra igual su recuadro con el
título, así que la grilla nunca se ve rota. Conviene que las fotos sean
horizontales y de menos de 1 MB para que la página cargue rápido.

## El logo

`marca/fv-monograma.png` es el monograma con fondo transparente, que es el que
va en los encabezados: el logo completo viene sobre blanco y en un sitio oscuro
se vería como un recuadro.

`marca/logo-fierro-veta.jpg` es el logo entero, para el PDF del cotizador, que
va sobre papel blanco. Se carga una vez en el cotizador, en **Empresa → Logo**,
y queda guardado en ese navegador. Se puede descargar desde
<https://cvargas.org/marca/logo-fierro-veta.jpg>.

## Publicación

GitHub Pages, en el dominio `cvargas.org`. Cada cambio que se sube a `main` se
publica solo en un par de minutos.

### La versión en los enlaces a css y js

Los `index.html` llaman a sus archivos con una versión pegada:

```html
<script src="indice.js?v=20261102b"></script>
```

GitHub Pages manda los archivos con `Cache-Control: max-age=600`, así que el
navegador se queda con la copia que bajó y durante un rato no vuelve a
preguntar: se publica un cambio y en pantalla sigue lo de antes. Con la versión
en el enlace, apenas cambia ese número la dirección es otra y el navegador baja
el archivo nuevo sí o sí.

**Al editar un `.js` o un `.css` hay que subir ese número** en el `index.html`
que lo llama. Si no, el cambio puede tardar en verse. Mientras tanto, un
recargado forzado —`Ctrl+Shift+R`— salta la caché a mano.
