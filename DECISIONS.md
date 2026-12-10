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

## D18 — Transferencia manual por curso, aprobación por actividad

**Decisión:** el administrador de la plataforma transfiere un curso concreto al servidor de contenidos mediante `POST /api/courses/:id/transfer` (super_admin). La aprobación es **por actividad**, no por curso: `POST /api/activities/:id/approve` y `/reject`.

**Motivo:** un curso con una actividad defectuosa no debe bloquear las demás. El instructor corrige la rechazada y el admin la revisa de nuevo mientras el resto sigue su camino. El estado del curso se **calcula** a partir de las actividades; nunca se fija a mano.

**Reglas de transición:**

```
activity: draft → in_review → approved | rejected
          rejected → in_review (tras corrección)
course:   todas approved            → approved
          alguna in_review          → in_review
          alguna draft/rejected     → draft
```

Transferir exige `course.status = 'approved'`. Verificado: `400` → `{"message":"Solo se pueden transferir cursos aprobados (estado actual: in_review)"}`.

**Validación del payload:** el DTO de este servidor usa `forbidNonWhitelisted: true`. Cualquier campo nuevo (como `externalConfig`) **debe declararse en el DTO**, no solo en el servicio; si no, la petición se rechaza con `400 "property X should not exist"` antes de tocar la lógica.

---

## D19 — Contenido de actividad: catálogo alojado o config externa

**Problema:** la plataforma no conocía el catálogo de este servidor. Sus actividades usaban `config` libre (`vimeoUrl`, `pdfUrl`, `wsUrl`, `quizId`), mientras que aquí el contenido vive en `catalog_items` con `media_assets` y bundles propios.

**Decisión:** se soportan **ambos orígenes en paralelo**, con resolución en cascada al leer:

```
1. catalog_item_id presente     → bundle/asset propio (URL relativa /api/media/…)
2. external_config presente     → URL absoluta externa (el visor la incrusta)
3. ninguno                      → 404 "no tiene contenido ejecutable"
```

**Nueva columna:** `transferred_activities.external_config jsonb`. La plataforma envía el `config` tal cual; este servidor **no lo interpreta**, solo lo almacena. La resolución a URL ejecutable ocurre en `catalog-read.service.ts` mediante `pickExternalUrl(type, config)`:

| Tipo | Campo buscado |
|---|---|
| `video` | `vimeoUrl` → convertida a `player.vimeo.com/video/<id>` |
| `game`, `game_standalone` | `gameUrl` → `wsUrl` |
| `quiz` | `quizUrl` → `wsUrl` |
| `reading` | `pdfUrl` → `url` |

**Motivo de la normalización:** `https://vimeo.com/123` es una página HTML que rechaza la incrustación; `https://player.vimeo.com/video/123` sí se deja. Lo mismo con YouTube.

**Consecuencia:** un curso puede mezclar actividades con catálogo y con config externa en el mismo envío. La transferencia no distingue; el visor decide en el último momento.

---

## D20 — `externalConfig` desaparecía en silencio

**Bug detectado:** tras transferir, `transferred_activities.external_config` quedaba `NULL` aunque la plataforma lo envía y el servicio lo escribe.

**Causa:** `ValidationPipe` global con `forbidNonWhitelisted: true`. `externalConfig` no estaba declarado en `TransferActivityDto`, así que se eliminaba **antes** de llegar al servicio. El endpoint respondía `200`, el upsert se ejecutaba, la columna quedaba vacía.

**Corrección:** `@IsOptional() @IsObject() externalConfig` en el DTO.

**Lección (segunda vez):** un campo nuevo necesita tres cosas, no una. `schema.ts` **y** `transfer.service.ts` **y** el DTO. Con `forbidNonWhitelisted`, olvidar el DTO es un fallo visible (`400`); con solo `whitelist`, es invisible (`NULL` silencioso). Mismo patrón que el `durationMinutes` de la sesión anterior.

**Verificación obligatoria tras añadir un campo:** `grep -c "<campo>" dist/<archivo>.js` — si el build no lo recompiló, el `dist` viejo responde.

---

## D21 — El visor pide el contenido solo al abrirse

**Decisión:** tres endpoints con granularidad distinta:

| Endpoint | Devuelve | Cuándo |
|---|---|---|
| `GET /api/content/courses` | lista con `activityCount` | al entrar a la sección |
| `GET /api/content/courses/:id/activities` | portadas + `durationMinutes` + `hasContent` | al abrir el curso |
| `GET /api/content/activities/:id/content` | `entryUrl` + `resources` | al pulsar una portada |

**Motivo:** un curso con 20 actividades que incluya juegos empaquetados puede pesar gigabytes. La pantalla de selección no debe descargarlos; solo baja las imágenes de portada.

**`hasContent`:** booleano derivado, `catalogItemId` presente **o** `pickExternalUrl()` resuelve algo. Permite distinguir visualmente las actividades sin contenido ejecutable (`family`, `group`) sin una petición por cada una.

---

## D22 — El LMS proxea el contenido, nunca lo pide directamente

**Decisión:** el navegador del alumno solo habla con el backend del LMS (`:3000`). Este reenvía al servidor de contenidos con el token de servicio.

```
navegador ──/api/edudin-content/*──▶ LMS :3000 ──X-Content-Key──▶ contenidos :3002
```

**Motivo:** el token de licencia no debe llegar al cliente. Un alumno con las herramientas del navegador podría extraerlo y consumir el catálogo completo de todas las escuelas.

**Sobre `entryUrl`:** contenidos devuelve rutas relativas (`/api/media/<assetId>/bundle/index.html`). Sin reescritura, el `<iframe>` las pediría al LMS, que no las sirve. El `ContentController` del LMS las reescribe a `/api/edudin-content/media/...` y hace de proxy binario (`rawGet`), reenviando `content-type` para que HTML, JS, CSS y fuentes funcionen dentro del iframe.

**Pendiente:** el `<iframe src>` **no envía** la cabecera `Authorization`. Las URLs de contenido que requieran JWT devolverán `401`. Solución acordada (no implementada): token firmado en query string generado al pedir `/content`.

---

## D23 — Aislamiento de `PORT` entre los tres proyectos

**Problema:** el LMS arrancó en `3002` en lugar de `3000`. `set -a; . ./.env` desde `edudin_content` exporta `PORT=3002` a la shell; `npm run start:dev` hereda ese entorno y `dotenv` **no sobrescribe** variables ya presentes.

**Solución:** `unset PORT` antes de arrancar, o `env -u PORT -u DATABASE_URL npm run start:dev`. Terminal distinta por proyecto como norma.

---

## Deuda técnica abierta

| # | Tema | Detalle |
|---|---|---|
| 1 | `content_deliveries.school_id` | Registra una fila por escuela activa. Conceptualmente el contenido es único; debería ser **una fila por curso+versión**. Las escuelas creadas después de una transferencia no tienen rastro. |
| 2 | `404` vs `503` en `ContentClientService` | Un `404` del servidor de contenidos (actividad sin contenido) se propaga como `503 Service Unavailable`. Debería llegar como `404`. |
| 3 | Iframe bloqueado | Algunos dominios envían `X-Frame-Options: DENY`. El visor debe mostrar un aviso en lugar de un iframe en blanco. |
| 4 | Curso "Fracciones" inconsistente | Quedó `transferred` con actividades `draft`/`in_review`: se transfirió sin aprobar. |
| 5 | Reset de contraseña en el LMS | El admin genera temporal sin SMTP, la ve en pantalla, pero el login la rechaza. Sospechas: el hash no se persiste, o `pin_hash` prevalece. |
| 6 | Licencia de escuela | `maestro1@escuela3.com` no accede al contenido EDUDIN: verificar `licenses.plan/status/expires_at` para `escuela3`. |
| 7 | Aprobación en lote | "Aprobar todas" del panel admin llama N veces al endpoint individual. Correcto (sin atajo privilegiado), pero N peticiones. |

---

## Verificación de la sesión

### Transferencia y contenido externo (D18–D23)

| Prueba | Resultado |
|---|---|
| Aprobar/rechazar actividad desde el panel admin | OK |
| Curso pasa a `approved` al aprobar todas sus actividades | OK |
| Transferir curso no aprobado | `400`, mensaje de estado actual |
| `POST /api/courses/:id/transfer` con curso `approved` | `201`, `version: 2` |
| `transferred_activities.external_config` tras transferir | **falló**: `NULL` (ver D20) |
| Corrección del DTO aplicada | `200`, `{"pdfUrl":"https://docs.edudin.com"}` guardado |
| `GET /edudin-content/courses/:id/activities` (LMS) | `hasContent: true` tras el arreglo |
| `GET /edudin-content/activities/:id/content` (LMS) | `entryUrl` absoluta desde config externa |
| Frontend LMS `/edudin` y `/edudin/courses/:id` | compila, rutas registradas |
| Sidebar: entrada "Contenido EDUDIN" | OK tras reescribir el archivo (`useMemo` duplicado) |
| Login en `:3000` con usuario de `escuela3` | **pendiente** (ver deuda 5 y 6) |

### Fase inicial (catálogo propio)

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
