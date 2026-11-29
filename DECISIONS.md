# DECISIONS.md — Servidor de contenidos EDUDIN

Bitácora de decisiones técnicas del servidor de contenidos.

---

## Contexto inicial

EDUDIN se compone de tres piezas independientes:

| Pieza | Puerto | Repositorio | Rol |
|---|---|---|---|
| Plataforma | 3001 | `edudin-platform` | Instructores crean cursos y actividades; admin revisa y aprueba |
| LMS | 3000 | `edudin-lms` | Alumnos consumen el curso |
| **Servidor de contenidos** | **3002** | **`edudin_content` *(este)*** | Custodia y entrega los recursos multimedia |

Este repositorio nació para resolver un hueco detectado: **el LMS no tiene reproductor**. `CourseDetail.tsx` mostraba el texto "Aquí irá el contenido… Próximo: reproductor Vimeo / juego 3D", y `CourseActivity` no incluía campo alguno con la URL del recurso. El contenido no existía como entidad servible.

---

## D1 — El servidor de contenidos es un proyecto independiente

**Decisión:** repositorio, base de datos, almacenamiento, autenticación y puerto propios. No comparte código, tablas ni usuarios con la plataforma ni con el LMS.

**Motivo:** los tres sistemas tienen ciclos de vida distintos. La plataforma se despliega con frecuencia alta (UI de instructores); el almacenamiento de contenido escala en disco y no debe arrastrar migraciones de la plataforma. La comunicación es HTTP exclusivamente.

**Consecuencia:** base `edudin_content` dentro del contenedor `lms-pg` (Postgres 16), para no levantar infraestructura adicional. El aislamiento es lógico (base separada), no físico.

---

## D2 — Contrato JSON de manifest para el LMS

**Decisión:** el servidor expone `GET /api/catalog/:id/manifest` devolviendo:

```json
{
  "id": "uuid",
  "slug": "fracciones-intro",
  "type": "video",
  "title": "Fracciones: introducción",
  "description": "…",
  "durationMinutes": 6,
  "coverUrl": "…/api/media/<uuid>",
  "poster": { "url": "…", "alt": "…" },
  "resources": [{
    "kind": "video",
    "role": "main",
    "url": "…",
    "provider": "uploaded | external",
    "originalUrl": null,
    "mime": "video/mp4",
    "sizeBytes": 123,
    "durationSeconds": 372,
    "posterUrl": "…"
  }],
  "trace": { "catalogItemId": "uuid", "source": "content-server" }
}
```

**Motivos de cada campo:**
- `poster` permite **poster + play**: el player no descarga el video hasta que el alumno pulsa reproducir. Crítico en escuelas con ancho de banda limitado.
- `resources[]` admite varios recursos por actividad (video + PDF de guía, por ejemplo).
- `provider` distingue binario alojado de referencia externa.
- `originalUrl` preserva la URL externa original (trazabilidad).
- `trace.catalogItemId` es el enlace con el catálogo, usado para auditoría y reportes.

**Aprobado por el usuario antes de implementar.**

---

## D3 — Tres tipos de recursos, dos orígenes

**Origen** (`resource_origin`): `uploaded` (binario en este servidor) | `external` (referencia a URL remota).

**Tipo** (`resource_kind`): `video` | `image` | `audio` | `pdf` | `html` | `link`.

Los tipos determinan cómo se previsualizan (poster + play para imagen/video/pdf/audio) y cómo se sirven. Los recursos `external` **no se descargan**: se registran y se sirven por proxy bajo demanda, de modo que si el origen externo cae, el problema es visible y localizable en lugar de silencioso.

---

## D4 — Dos roles: admin y creator

**Decisión:** rol en la tabla `admin_users` (enum `admin_role`).

| Rol | Permisos |
|---|---|
| `admin` | Gestiona usuarios, ve reportes, publica/archiva **cualquier** ítem |
| `creator` | Sube contenido y gestiona **solo** lo que él mismo creó |

**Motivos:** separar producción de contenido de su publicación. Un creador no debe poder publicar sin revisión; un administrador no debería tener que subir archivos.

**Implementación:** `RolesGuard` + decorador `@Roles()`. La propiedad se valida en `CatalogService.assertCanEdit()`: el creator solo pasa si `catalog_items.created_by === user.id`.

**Salvaguardas adicionales:**
- No se puede eliminar ni degradar al último administrador activo.
- No se puede eliminar a un usuario con ítems de catálogo (se sugiere desactivarlo).

---

## D5 — Doble candado de acceso

| Superficie | Protección |
|---|---|
| Gestión (catálogo, media, usuarios, reportes) | JWT de este servidor |
| Lectura pública del catálogo y manifest | Header `X-Content-Key` |
| Binarios `/api/media/:id` | Sin auth (el UUID opaco actúa como token) |

**Motivo:** la plataforma y el LMS consumen el catálogo sin sesión de usuario; una API key compartida basta y evita acoplar los tres sistemas a un único proveedor de identidad. Para los binarios, el UUID v4 es inadivinable y permite URLs estables y cacheables.

---

## D6 — `deleteOutDir: false` en `nest-cli.json`

**Problema:** `nest build` con `deleteOutDir: true` borraba `dist/` completo, incluida `dist/web` (la frontpage compilada por Vite), que quedaba eliminada en cada compilación de la API.

**Decisión:** desactivarlo. Ambos artefactos conviven en `dist/`.

**Consecuencia:** hay que limpiar a mano cuando se cambia la estructura de ficheros (`rm -f tsconfig.build.tsbuildinfo`).

---

## D7 — SPA y API en el mismo puerto

**Decisión:** `main.ts` sirve `dist/web` con `useStaticAssets` y un fallback a `index.html` para rutas sin extensión que no empiecen por `/api`.

**Intento fallido:** `setGlobalPrefix("api", { exclude: ["/", "*"] })` desregistró el prefijo de **todas** las rutas, dejándolas como `/catalog`, `/users`, etc. Se revirtió a `setGlobalPrefix("api")` sin exclusiones y el fallback se resolvió con middleware explícito.

---

## D8 — URL pública de media: `/api/media/:id`

**Bug detectado:** `publicAssetUrl()` generaba `http://localhost:3002/media/<uuid>`, pero la ruta real (con el prefijo global) es `/api/media/<uuid>`.

**Impacto:** todas las URLs del manifest habrían dado 404 a la plataforma y al LMS — silenciosamente, porque `/media/<uuid>` caía en el fallback SPA y devolvía **200 con HTML**, que un `<video src>` interpreta como archivo corrupto en lugar de error de red.

**Corrección:** `MEDIA_ROUTE_PREFIX = "api/media"`. Verificado: `GET /api/media/<uuid>` → `200 image/png`.

---

## D9 — Desalineación entre Multer y la base de datos

**Bug detectado:** `diskStorage` de Multer escribía el archivo como `storage/tmp-<uuid>-<nombre>`, mientras `saveUpload()` registraba en la BD la ruta `storage/<kind>/<uuid>.<ext>` — una ruta donde el archivo **nunca existía**.

**Síntoma:** subida exitosa (200 con asset), pero `GET /api/media/:id` → `404 "Archivo no encontrado en disco"`.

**Corrección:** Multer toma las decisiones de destino y nombre (`<kind>/<uuid><ext>`) y `saveUpload()` reconstruye la ruta a partir de `file.filename`. La ruta registrada y la del disco son ahora la misma por construcción.

**Lección aplicada:** el nombre definitivo del archivo lo decide un solo componente. Toda duplicación de esa lógica es una fuente de desalineación.

---

## D10 — Mapeo de enums entre sistemas (pendiente)

Los enums **no coinciden** entre EDUDIN y el LMS:

| EDUDIN | LMS |
|---|---|
| `video` | `video` |
| `game_standalone` · `game_after_video` | `game` |
| `quiz` | `quiz` |
| `reading` | `reading` |
| `family` | `family` |
| `group` | `group` |
| `teacher_task` | *(no existe)* |

`activity_kind` de este servidor usa la nomenclatura del LMS (`game`), que es el consumidor final.

**Pendiente de decisión:** dónde vive la traducción. Opciones: (a) en la plataforma al guardar el `catalogItemId`, (b) en el LMS al leer el manifest, (c) en este servidor exponiendo ambos campos. No bloquea el funcionamiento actual.

---

## D11 — El origen del contenido es excluyente

En la plataforma, una actividad toma su contenido **o** del catálogo **o** de una URL propia, nunca de ambos.

**Motivo:** dos fuentes para el mismo dato es una fuente de bugs (¿cuál gana si las dos están llenas?). Con exclusividad, `config` tiene una sola forma posible:

```json
{ "catalogItemId": "uuid" }        // del catálogo
{ "vimeoUrl": "…" }                // manual
```

**Consecuencia:** el selector de origen es un control explícito de dos estados, y la validación del formulario impide guardar sin selección.

---

## D12 — `provider: external` no es reproducible directo

**Bug detectado:** un recurso de tipo `video` registrado como externo con una URL de Vimeo devuelve en el manifest:

```json
"url": "https://vimeo.com/1244479200",
"posterUrl": "https://vimeo.com/1244479200"
```

Ambas son **páginas HTML**, no medios. `<video src="https://vimeo.com/…">` falla en silencio, y `<img src="https://vimeo.com/…">` no pinta nada.

**Corrección (lado del consumidor):** el player del LMS detecta Vimeo y YouTube, extrae el id y usa el **iframe del reproductor incrustado**. Para video externo de otro proveedor, cae a `<video>` con el poster real (`coverUrl`), nunca con `posterUrl`.

**Regla aplicada:** `posterUrl` solo se usa si la URL termina en una extensión de imagen. El backend lo rellena con la URL del recurso, que no lo es.

**Pendiente:** `posterUrl` del manifest externo debería ser `null` en lugar de repetir la URL del recurso. Hoy el consumidor lo compensa; el contrato sigue siendo engañoso.

---

## D13 — Bundles: ZIP descomprimido servido como sitio estático

**Decisión:** un juego o cuestionario autocontenido se entrega como un paquete ZIP que este servidor descomprime y sirve como sitio estático.

**Contrato del paquete:**
- Debe contener `index.html` en la raíz, o en un único directorio envolvente (caso de `vite build` empaquetado como `mi-juego/dist/`). `detectRootPrefix()` lo detecta y lo elimina.
- El resto de archivos se sirven tal cual, con MIME deducido por extensión.

**Endpoints:**

| Ruta | Auth | Rol |
|---|---|---|
| `POST /api/media/bundle` | JWT | Sube el ZIP, valida y descomprime |
| `GET /api/media/:id/bundle/*path` | pública | Sirve los archivos del paquete |
| `GET /api/media/:id/meta` | JWT | Devuelve `entryUrl` si es bundle |

**Motivo de empaquetar en ZIP:** un juego de `vite build` son decenas de archivos (HTML, JS con hash, CSS, assets). Subirlos uno a uno rompe la integridad de las rutas relativas y multiplica las peticiones. El ZIP los conserva como árbol y viaja en una sola subida.

---

## D14 — Seguridad al descomprimir

Descomprimir un ZIP de origen no confiable expone a tres ataques distintos. Cada uno con su defensa:

| Ataque | Defensa | Dónde |
|---|---|---|
| **Zip-slip**: la entrada `../../etc/passwd` escribe fuera del destino | `assertSafeEntryPath()` rechaza rutas absolutas, `..` y profundidad > 10. Se validan **todas** las entradas antes de escribir la primera. | `installFromZip()` |
| **Zip bomb**: comprimido pequeño, expandido gigante | Control del tamaño declarado antes de extraer **y** del tamaño real escrito durante la extracción (500 MB). Máximo 5000 entradas. | `installFromZip()` |
| **Traversal en lectura** | `streamBundleFile()` normaliza la ruta y verifica que el destino resuelto siga dentro del directorio del bundle. | `streamBundleFile()` |

**Regla aplicada:** validar todo antes de tocar el disco. Un paquete que falla a mitad de la extracción deja el directorio limpio porque `installFromZip()` lo borra completo en el `catch`.

**Aislamiento en el consumidor:** el LMS incrusta el bundle en `<iframe sandbox="allow-scripts">` **sin** `allow-same-origin`. El JavaScript del juego corre, pero no puede leer cookies ni el token del alumno. Defensa contra XSS almacenada.

**Por qué el doble límite en la zip bomb:** comprobar solo el tamaño declarado es insuficiente, porque el ZIP miente o declara cero. Comprobar solo el real no protege de llenar el disco antes de detectarlo. Se necesitan ambos.

---

## D15 — Fallback SPA en los bundles

Cualquier ruta inexistente dentro del bundle devuelve `index.html` en lugar de 404.

**Motivo:** un juego con router por historia (`/nivel/3`) rompe al recargar si el servidor responde 404. El fallback deja que el router del cliente tome el control, que es el comportamiento esperado de una SPA.

**Consecuencia:** no se distingue "archivo faltante" de "ruta de la SPA". Si un asset no carga, el navegador recibe HTML con 200 y falla al parsearlo. El error es visible en consola pero no en el status HTTP.

---

## D16 — `unzipper` como dependencia

**Motivo:** permite validar las entradas **antes** de extraerlas (`Open.file()` devuelve el listado con rutas y tamaños sin escribir nada) y extraer archivo por archivo con control del tamaño acumulado. `adm-zip` extrae todo de golpe; `yauzl` lo permite pero con una API de callbacks más laboriosa.

**Bug encontrado:** con `esModuleInterop`, `import { open } from "unzipper"` **compila pero falla en ejecución** (`open is not a function`). Sus exports reales son `Parse`, `ParseOne`, `Extract`, `Open`. Forma correcta:

```ts
import unzipper from "unzipper";
const directory = await unzipper.Open.file(zipPath);
```

**Lección:** la compilación no valida los exports de un módulo CJS con `esModuleInterop` activo. Solo se detecta ejecutando.

---

## D17 — `posterUrl` ya no repite la URL del recurso

Complementa D12. El backend rellenaba `posterUrl` con la URL del recurso, que para un video externo es una página HTML. Ahora:

```ts
posterUrl: a?.kind === "image" ? this.assetUrl(a) : null
```

Un recurso externo de tipo `video` devuelve `posterUrl: null` y el consumidor cae a `coverUrl`, que sí es una imagen real.

---

## Verificación de la sesión

Todas las pruebas ejecutadas contra la API en vivo (`:3002`):

| Prueba | Resultado |
|---|---|
| SPA `/`, `/login`, `/item/:id` | 200 |
| Login admin / creator | JWT con rol correcto |
| Subida de archivo → binario servido | 200, `image/png` |
| Crear ítem y publicarlo | correcto |
| `GET /api/catalog` sin `X-Content-Key` | 403 |
| `GET /api/catalog` con key (solo publicados) | correcto |
| `GET /api/catalog/:id/manifest` | contrato exacto |
| Creator → `/api/users` | 403 |
| Creator edita ítem ajeno | 403 |
| Creator intenta publicar | 403 |
| Creator listado → solo sus ítems | correcto |
| Reporte de contenido | totales por tipo, usuario y almacenamiento |

### Bundles (fase actual)

| Prueba | Resultado |
|---|---|
| Compilación con `BundleService` | OK |
| `POST /api/media/bundle` registrada | OK |
| `GET /api/media/:id/bundle/*path` registrada | OK |
| Instalación de un ZIP real | **falló**: `open is not a function` (ver D16) |
| Corrección aplicada | `unzipper.Open.file()` |
| Re-verificación | **pendiente** — el terminal de la sesión dejó de responder |
| Rechazo zip-slip | **pendiente de probar** |
| Rechazo ZIP sin `index.html` | **pendiente de probar** |
| Fallback SPA en lectura | **pendiente de probar** |

---

## Integración (opción B) — estado

| Pieza | Cambio | Estado |
|---|---|---|
| LMS `lib/api.ts` | `CourseActivity.config` + `catalogItemIdOf()` + `getActivityManifest()` | hecho |
| LMS `vite.config.ts` | proxy `/api/content` → `:3002` con `X-Content-Key` | hecho |
| LMS `ActivityPlayer.tsx` | reproductor por tipo (poster+play, Vimeo/YouTube embed, PDF, bundle) | hecho |
| LMS `CourseDetail.tsx` | placeholder sustituido por `<ActivityPlayer>` | hecho |
| LMS backend `courses.service.ts` | `config` añadido al `select` de `getById()` | **pendiente de aplicar** |
| Plataforma `web/api.ts` | `CatalogItem`, `ACTIVITY_TO_CONTENT_KIND`, `listContentCatalog()` | hecho |
| Plataforma `NewActivityModal.tsx` | selector excluyente catálogo/manual | hecho |
| Plataforma `vite.config.ts` | proxy `/api/content` → `:3002` | hecho |
| Plataforma `transfers.service.ts` | ya enviaba `config` al LMS | sin cambios |
| Enums (D10) | mapeo resuelto en `ACTIVITY_TO_CONTENT_KIND` | hecho |

**Riesgo identificado:** el LMS sincroniza el catálogo con TTL. Un `catalogItemId` recién guardado no aparece en el curso del alumno hasta la siguiente transferencia o re-sincronización.

---

## Puesta en marcha

```bash
npm install
# .env: PORT, DATABASE_URL, CONTENT_API_KEY, PUBLIC_BASE_URL,
#       JWT_SECRET, JWT_EXPIRES_IN, ADMIN_EMAIL/PASSWORD, CREATOR_EMAIL/PASSWORD

docker exec -i lms-pg psql -U postgres -d edudin_content \
  < src/db/migrations/0000_content_server.sql
docker exec -i lms-pg psql -U postgres -d edudin_content \
  < src/db/migrations/0001_admin_roles.sql
docker exec -i lms-pg psql -U postgres -d edudin_content \
  < src/db/migrations/0002_bundle_kind.sql

npm run seed          # crea admin y creator

npx vite build && npx nest build
set -a && . ./.env && set +a && node dist/main   # http://localhost:3002
```

Desarrollo con recarga: `npx nest start --watch` (API) y `npx vite` (frontpage :5174, proxy a 3002).

---

## Pendiente de decisión

- Retención y purga de recursos huérfanos (assets subidos sin ítem asociado). Hoy se acumulan sin límite.
- Tamaño máximo de subida: 500 MB en código; falta confirmarlo contra el almacenamiento real.
- Despliegue de producción de `PUBLIC_BASE_URL` y de los binarios (hoy solo validado en local).
