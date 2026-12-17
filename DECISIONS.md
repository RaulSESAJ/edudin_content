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

## D24–D36 — Integración LMS ↔ contenidos (movidas)

Estas decisiones no pertenecen a este repositorio: describen el LMS y su vínculo con la
licencia, no el servidor de contenidos. Se trasladaron íntegras a:

```
/home/rauljacinto/lms-dinamico/vite-project/DECISIONS.md   (D24–D37)
```

Resumen de lo que quedó allí, para quien busque el hilo desde este repo:

| # | Tema |
|---|---|
| D24 | Vincular el LMS a la escuela por ID, no por nombre |
| D25 | `licenseKey` incorrecta: formato hex vs base64 |
| D26 | `LICENSE_JWT_SECRET` idéntico en los tres proyectos |
| D27 | Diagnóstico con `openssl` + `psql` |
| D28 | Ciclo de licencia antes de tocar el esquema |
| D29 | `platform_school_id` era duplicado de `core_school_id`; revertido con `0021` |
| D30 | Identidad de escuela desde el JWT, caché de token por escuela |
| D31 | Tres autorizaciones en cascada; `basic` no puede sincronizar |
| D32 | El contenido real es enlace externo, no bundle |
| D33 | Vite elimina `/api` (`rewrite`); rutas reales del backend |
| D34 | Argon2 y contraseñas con espacio inicial |
| D35 | Los `$` de un hash argon2 rompen shell y `psql -v` |
| D36 | `ContentClientService`: instancia única |

**Punto de contacto con este repo:** el servidor de contenidos expone
`GET /api/content/activities/:id/content` con `entryUrl` que, según D32, es hoy una URL
absoluta externa (`https://docs.edudin.com`), nunca un bundle `/api/media/…`. El fallback a
bundles de D13–D15 sigue implementado y disponible, pero el catálogo actual no lo usa.

---

## D37 — Tres repositorios separados; el contrato compartido está pendiente

**Alternativa considerada:** convertir este repositorio en rama de `edudin-platform`.

**Descartada.** Una rama comparte historial y directorio de migraciones; no separa
despliegues. Los tres proyectos tienen remotos e historiales independientes:

```
lms-edudin          RaulSESAJ/lms-edudin
edudin_content      RaulSESAJ/edudin_content        (este)
edudin-platform     RaulSESAJ/edudin-platform
```

Unirlos en ramas obligaría a reescribir dos historiales, metería `DELETE` de contenidos en el
diff de la plataforma y haría que el runner de migraciones de cada proyecto viera las del
otro. No reduce acoplamiento: siguen siendo tres procesos, tres bases y tres puertos.

**Motivo original de la separación (D1), vigente:** el almacenamiento de contenido escala en
disco y no debe arrastrar migraciones de la plataforma.

**Lo que sí falta —duplicación real de código:**

| Definición | Plataforma | Contenidos | LMS |
|---|---|---|---|
| Cliente de token de licencia | firma | verifica | pide |
| Tipos `LicenseToken` / plan | parcial | sí | sí |
| Mapeo `activity_kind` (D10) | sí | sí | sí |
| Contrato `entryUrl` / `resources` | — | expone | consume |

**Decisión propuesta, no implementada:** paquete `edudin-contracts` (npm privado o workspace)
con `license-token.ts`, `activity-kind.ts` y `content-manifest.ts`. Ningún proyecto importa
código de otro; los tres importan el contrato. Un cambio de contrato rompe la compilación de
los tres, que es el comportamiento deseado.

**Cuándo reconsiderar la unificación:** si contenidos deja de ser un servicio independiente,
si plataforma y contenidos pasan a compartir tablas, o si el almacenamiento crece hasta
necesitar infraestructura propia.

---

## Deuda técnica abierta

**Problema:** el LMS estaba asociado a una escuela local ("Escuela 3 EDUDIN") sin nexo
explícito con `schools` de la plataforma. La licencia se validaba contra `EDUDIN_SCHOOL_ID`
del `.env`, un valor huérfano: nada garantizaba que apuntara a una escuela real ni que la
`licenseKey` correspondiera a esa escuela.

> **REVISADO — ver D29.** Las columnas `platform_school_id`/`platform_slug` fueron un
> **duplicado**: `schools.core_school_id` ya existía (`notNull` + `unique`) con el mismo
> propósito. La migración `0021` las elimina. El mapeo descrito aquí sigue siendo válido;
> la columna `core_school_id` es la única fuente de verdad.

**Decisión original:** la tabla `schools` del LMS gana dos columnas:

```sql
ALTER TABLE schools ADD COLUMN IF NOT EXISTS platform_school_id uuid;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS platform_slug varchar(128);
CREATE UNIQUE INDEX schools_platform_school_id_uniq
  ON schools (platform_school_id) WHERE platform_school_id IS NOT NULL;
```

Mapeo acordado:

| Escuela LMS | `platform_school_id` | Motivo |
|---|---|---|
| Escuela 3 EDUDIN | `b20ddddd-…` (Colegio San Juan) | Tiene licencia y alumnos reales |
| EDUDIN | `NULL` | Dummy de instructor |
| Escuela Test 2 | `NULL` | Sin licencia → debe dar `403` |

**Motivo de `NULL` y no borrado:** el link es reversible y conserva usuarios, cursos y
actividad. Borrar y recrear habría destruido el ciclo ya validado (curso Álgebra, usuario
`maestro1`, sesiones).

**Consecuencia:** `ContentClientService` deja de depender de `EDUDIN_SCHOOL_ID` como fuente
de verdad y lo resuelve en BD (`schools.platform_school_id`). El `.env` es un artefacto de
despliegue; la identidad de una escuela es dato, no configuración.

**Estado:** migración `0020` **aplicada**. DDL ejecutado a mano con `psql` (`IF NOT EXISTS`),
no por el runner: el archivo se creó en el workspace equivocado
(`edudin_content/apps/api/…`) y llegó al directorio del LMS **después** de la ejecución del
runner. El runner no falló —honestamente reportó `17 archivo/s` sobre `0003…0019`— pero el
efecto es deriva: `0020` no figura en `_applied_sql_migrations`.

**Corrección:** re-ejecutar `node scripts/apply-sql-migrations.mjs`; es idempotente y
registrará `0020` sin volver a romper nada.

**Lección:** el runner no limita migraciones (`filter: migrationIndex(f) > 2`, sin techo).
Un «N archivo/s» menor de lo esperado significa **el archivo aún no estaba en disco**, no un
límite interno. Verificar `ls src/db/migrations/*.sql | wc -l` antes de diagnosticar el script.

**Esquema aplicado:**

```
platform_school_id | uuid
platform_slug      | character varying(128)
"schools_platform_school_id_uniq" UNIQUE, btree (platform_school_id)
                                   WHERE platform_school_id IS NOT NULL
```

**Slugs reales del LMS** (necesarios para el link):

| id | slug | name |
|---|---|---|
| `bec07ef4-…` | `edudin` | EDUDIN |
| `b98174e1-…` | `escuela-benito-juarez` | Escuela 3 EDUDIN |
| `6b40eab3-…` | `escuela-test-2` | Escuela Test 2 |

**Pendiente:** el `UPDATE` del link (el primer intento llevaba un placeholder literal y
devolvió `UPDATE 0`).

---

## D25 — `licenseKey` incorrecta: síntoma y diagnóstico

**Síntoma:** `POST /api/license/token` devolvía cuerpo sin `token`; `TOKEN` quedaba vacío y
todo el proxy de contenido caía en `503`.

**Diagnóstico:** el `license_key_hash` guardado en la plataforma **no** era el HMAC de la
clave del LMS. La comparación de formatos lo delató:

```
calc base64: tAmFi9W73enJ6LIiY9MM792sdkpAT/l53PiFoqCtr6E=   (44 chars)
stored:      89d0ed9ec6e0ed4d9bb4538577c42acc0810825eb2…   (64 chars)
```

64 caracteres → el almacenamiento es **hex**, no base64. Comparar base64 contra el campo da
falso aunque las claves fueran iguales.

**Lección:** antes de concluir "la clave es incorrecta", verificar **formato** (`length`,
alfabeto `[0-9a-f]` vs base64) además del valor. Comparación correcta, sin Node:

```bash
NEWHASH=$(printf '%s' "$KEY" | openssl dgst -sha256 -hmac "$LICENSE_JWT_SECRET" | awk '{print $NF}')
```

**Estado: cerrado.** Causa raíz: la `licenseKey` del `.env` del LMS estaba desalineada con
el `license_key_hash` de `colegio-san-juan`. El primer `UPDATE` falló por ejecutarse en una
shell sin `set -a; . ./.env` (entorno vacío → psql sin `DATABASE_URL` válida o con otro).
Repetido en la misma shell que el `SELECT current_database()`, funcionó.

Verificación final (`edudin_platform`, `licenses` en `schools`):

```
id:      b20ddddd-de2e-45d2-a4e8-9973aacf8dcc   (= EDUDIN_SCHOOL_ID)
status:  active
len:     64   es_hex64: t
prefijo: bc455776dbbb17e6…
[ "$CALC" = "$STORED" ] → COINCIDE
```

**Dato de esquema a tener en cuenta:** en producción `schools` no tiene índice único sobre
`slug` (el bloque `Indexes:` de `\d schools` está vacío). La unicidad de `slug` no está
garantizada por la BD; los scripts deben usar `WHERE slug=` sobre una fila ya verificada.

**Regla añadida:** nunca emitir `UPDATE` sobre `schools` sin `SELECT current_database()` y
`\d schools` en la misma shell y con el mismo `DATABASE_URL`. Cargar el entorno con
`set -a; . ./.env; set +a` **en la misma invocación** que el `psql`, sin excepciones.

---

## D26 — `LICENSE_JWT_SECRET` debe ser idéntico en los tres proyectos

El secreto con el que la plataforma firma el token y el que lo verifica el servidor de
contenidos debe coincidir byte a byte. El del LMS hoy está **vacío**
(`sha256` de cadena vacía = `e3b0c442…`).

**Decisión:** sincronizarlo desde `edudin_content/.env` hacia el `.env` del LMS y verificar
con huella, nunca imprimiendo el secreto:

```bash
for f in $SRC /path/edudin-platform/.env "$DST"; do
  v=$(grep -E '^LICENSE_JWT_SECRET=' "$f" | cut -d= -f2-)
  echo "$f: ${#v} sha=$(printf '%s' "$v" | sha256sum | cut -c1-12)"
done
```

Los tres `sha` deben coincidir. **Pendiente de aplicar.**

**Variables del LMS involucradas:** `EDUDIN_PLATFORM_URL` (:3001), `EDUDIN_CONTENT_URL`
(:3002), `EDUDIN_SCHOOL_ID`, `EDUDIN_LICENSE_KEY`, `LICENSE_JWT_SECRET`. La clave
`EDUDIN_LICENSE_KEY` es el nombre real usado; `LMS_LICENSE_KEY` no existe.

---

## D27 — Diagnóstico con `openssl` + `psql`, no con heredocs de Node

Dos tropiezos de procedimiento con coste real:

1. **Heredoc en terminal remota.** El bloque `<<'EOF'` con JavaScript se partió en líneas
   sueltas (`syntax error near unexpected token '('`, `!rows[0]: event not found`). Escribir
   el script en `/tmp/…/check.mjs` es más robusto que un heredoc largo en shell interactiva.
2. **`!` en bash interactivo** activa expansión de historial. `set +H` lo desactiva.

**Regla:** verificar licencias y hashes con `openssl` + `psql` en una línea. Menos superficie
de fallo y diagnóstico más rápido.

---

## D28 — El ciclo de licencia se cierra antes de tocar el esquema

**Orden acordado de la Fase 1↔2:**

```
0. Verificar/regenerar licenseKey (hash hex)     ← abierto (D25)
1. Migración 0020: platform_school_id/slug       ← bloqueado por 0
2. UPDATE schools (link Escuela 3 → Colegio SJ)
3. ContentClientService: schoolId desde BD
4. Sincronizar LICENSE_JWT_SECRET (D26)
5. curl 3001 → token → 3002 → 200               ← criterio de cierre
6. Caso negativo: escuela sin link → 403
```

**Criterio de cierre:** `GET localhost:3002/api/content/courses` con `Authorization: Bearer
<token>` devuelve `HTTP 200` con el JSON de Álgebra. ~~Con eso el contenido licenciado deja de
depender de `X-Content-Key`.~~ **CUMPLIDO**: `200` con `Algebra`, 2 actividades, v4.

**Motivo del orden:** vincular antes de tener la licencia válida produce `403`/`503`
ambiguos; no se sabría si falla el link o la clave. Una variable a la vez.

**Pendiente de esta fase:** migración `0020` (`platform_school_id`) y `UPDATE` del link. La
licencia ya está validada, así que un `403` tras el link sería atribuible **solo** al link.

---

## D29 — `platform_school_id` era un duplicado: se revierte con `0021`

**Bug de diseño:** `0020` añadió `schools.platform_school_id` y `platform_slug` para
identificar la escuela de la plataforma, **sin comprobar antes** que `schools` ya tenía
`core_school_id` (`varchar`, `NOT NULL`, `UNIQUE`) exactamente para eso.

```
core_school_id      | character varying | not null    ← ya existía
platform_school_id  | uuid              |             ← duplicado de 0020
```

**De dónde viene la confusión:** la sesión anterior buscó la columna con `\d schools | grep
school` en un `DATABASE_URL` incorrecto (base de otro proyecto), no la encontró y concluyó
que había que crear una. El dato ya existía; el diagnóstico estaba sobre la base equivocada.

**Lección:** un `grep` fallido sobre un esquema no prueba ausencia. Antes de crear una
columna, `SELECT column_name FROM information_schema.columns WHERE table_name='schools'`
sobre la base confirmada con `current_database()`.

**Migración `0021_drop_platform_duplicate.sql`:** copia `platform_school_id` →
`core_school_id` solo donde difieran, borra el índice único de `0020` y elimina ambas
columnas. Idempotente por construcción (`IS DISTINCT FROM`, `DROP ... IF EXISTS`).

**Estado:** archivo en `apps/api/src/db/migrations/` del LMS. **No aplicado** aún — el runner
no se ejecutó en la sesión.

---

## D30 — La identidad de la escuela sale del JWT, nunca del `.env`

**Decisión:** `ContentClientService` resuelve la escuela en cada petición:

```
user.schoolId (JWT claim) → SELECT schools.core_school_id WHERE id = $1 → coreSchoolId
```

Triple validación, en este orden:

1. Sin `schoolId` → `403 "El usuario no pertenece a una escuela con licencia EDUDIN"`
2. Sin fila o `core_school_id` que no cumpla `^[0-9a-f]{8}-…` → `403 "La escuela no está
   vinculada a una licencia EDUDIN"`
3. Token rechazado por `:3001` → `503`

La validación de formato UUID es **la** que separa escuelas vinculadas de locales: las
creadas localmente guardan `local-<slug>` y caen en el caso 2.

**Motivo de la caché por escuela:** con una sola entrada global, la primera escuela en pedir
token servía su token a las demás y se veía contenido ajeno. `Map<coreSchoolId, CachedToken>`
+ `Map<coreSchoolId, Promise>` para deduplicar renovaciones en vuelo. Renovación 1 h antes de
expirar.

---

## D31 — El plan `basic` no puede sincronizar: tres autorizaciones encadenadas

**Hallazgo:** `POST /catalog/sync` con `admin2` (school_admin de una escuela sin licencia)
devolvió `403 "Tu usuario no tiene permiso de autoría de contenido"` — **antes** de llegar a
la validación de licencia.

Tres verificaciones independientes, en cascada:

| # | Verificación | Fuente | Mensaje |
|---|---|---|---|
| 1 | Rol | `RolesGuard` | `Rol no autorizado` |
| 2 | Plan `extended` | `canAuthorContent` | `Tu usuario no tiene permiso de autoría de contenido` |
| 3 | Escuela vinculada | `resolveCoreSchoolId` | `La escuela no está vinculada a una licencia EDUDIN` |

**Consecuencia:** con `plan: "basic"` (caso de Colegio San Juan) **ninguna** escuela puede
sincronizar. El estado `skipped` de `catalog_sync_log` —diseñado en `CatalogSyncService`— es
**inalcanzable** hoy, porque la capa 2 corta antes.

**Abierta la decisión:** ¿es el sync función de autoría o de consumo? Si `basic` solo
consume, sincronizar catálogo le sirve para mostrar actividades. Dos caminos:
(a) el sync valida licencia pero no plan; (b) `basic` lee en vivo desde `:3002` sin caché.

---

## D32 — El contenido real no es bundle sino enlace externo

**Hallazgo:** `GET /edudin-content/activities/:id/content` devolvió

```json
{"id":"c3a670e4-…","type":"reading","title":"Numeros",
 "entryUrl":"https://docs.edudin.com","resources":[]}
```

Y `SELECT count(*) FROM activities_cache WHERE payload->>'entryUrl' LIKE '/api/media/%'`
devolvió **0 filas**.

**Conclusiones:**

- `hasContent: true` significa «existe algo que abrir», **no** «hay bundle empaquetado».
- Todas las actividades del catálogo actual apuntan a URLs absolutas externas.
- La reescritura `startsWith("/api/media/")` no se activa nunca.
- El proxy de binarios (`rawGet` + `/edudin-content/media/:assetId/*path`) es **especulativo**:
  implementado y compilado, sin tráfico real que lo ejercite.

**Implicación de producto:** si todo el contenido es externo, el LMS es un **catálogo con
enlaces**, no un reproductor de bundles. El visor debe clasificar el `entryUrl` en tres casos
—`bundle` (relativo `/api/media/`), `external-link` (`http…`), `inline`— y decidir por tipo.
El `<iframe>` directo a `docs.edudin.com` fallará si el origen envía `X-Frame-Options: DENY`
(deuda 3).

---

## D33 — Vite elimina `/api` antes de reenviar al backend

**Bug operativo con coste alto:** `curl localhost:3000/api/auth/login` → `404 Cannot POST
/api/auth/login`, mientras el navegador iniciaba sesión sin problema.

**Causa:** `vite.config.ts` del LMS:

```ts
proxy: { "/api": { target: "http://localhost:3000",
                   rewrite: (path) => path.replace(/^\/api/, "") } }
```

`/api/auth/login` llega al backend como `/auth/login`. El backend **no tiene**
`setGlobalPrefix`; cada controller declara el suyo (`auth`, `catalog`, `edudin-content`).

**Rutas reales:**

```
POST /auth/login
GET  /catalog/courses
POST /catalog/sync
GET  /edudin-content/courses
GET  /edudin-content/license
GET  /edudin-content/media/:assetId/*path
```

**Lección:** cuando el frontend funciona y `curl` da `404`, la diferencia está en el proxy.
Verificar `server.proxy.rewrite` antes de sospechar del controller.

---

## D34 — Argon2 con contraseña que arrastra espacio: verificar contra el hash

**Síntoma:** el navegador entraba con `maestro1@escuela3.com`, `curl` devolvía `401
Credenciales inválidas`. `TOKEN_A` quedaba vacío (`len=0`).

**Diagnóstico:** en lugar de adivinar, `argon2.verify()` contra el hash real:

```bash
psql "$DATABASE_URL" -tAc "SELECT password_hash FROM users WHERE email='…';" > /tmp/h.txt
node -e "
const a=require('argon2'),fs=require('fs');
const h=fs.readFileSync('/tmp/h.txt','utf8').trim();
for (const p of ['NuevaPass123!',' NuevaPass123!','passwd'])
  a.verify(h,p).then(ok=>console.log(JSON.stringify(p),ok));
"
```

Resultado: `" NuevaPass123!"` → `true`. **La contraseña tiene un espacio inicial.**

**Regla:** ante un `401` que contradice al navegador, verificar con `argon2.verify` directo.
Es una llamada y elimina toda ambigüedad. Las contraseñas del LMS son `argon2id`, 97 chars,
`argon2.hash(pwd)` sin opciones.

---

## D35 — Los `$` de un hash argon2 rompen shell y `psql -v`

**Dos fallos de procedimiento, misma causa:**

1. `node -e "…hash('Prueba403' \"$HASH\")…"` → la shell expandió `$HASH` dentro de las
   comillas dobles y el `$argon2id$v=19$m=…` se reinterpretó como variables → `SyntaxError`.
2. `psql -v h="$HASH" -c "… password_hash = :'h'"` → mismo problema, `syntax error at or
   near ":"`.
3. `printf '%q' "$HASH"` → escapa para **shell**, no para SQL; metió `\,` y `\$` →
   `syntax error at or near "\"`.

**Solución que funciona:** el hash nunca pasa por la línea de comandos. De `node` a variable
de entorno, escapado en JS (`'` → `''`), y a `psql` por `stdin`:

```bash
export HASH=$(node -e "require('argon2').hash('X').then(h=>process.stdout.write(h))")
node -e "const h=process.env.HASH.replace(/'/g,\"''\");
process.stdout.write(\"UPDATE users SET password_hash = '\"+h+\"' WHERE email='…';\")" \
  | psql "$DATABASE_URL"
```

**Regla:** todo comando con un hash argon2 va en un `.sh` con heredoc `<<'SCRIPT'`, nunca
pegado directo en la terminal. `printf '%q'` es para shell, no para SQL.

---

## D36 — `ContentClientService` se inyecta un módulo, no se duplica

`EdudinContentModule` exporta `ContentClientService`; `CatalogModule` lo importa para que
`CoreCatalogHttp` lo inyecte. Riesgo: si también se registra en `AppModule`, Nest crea **dos
instancias** y cada una mantiene su propia caché de tokens (peticiones duplicadas a `:3001`,
no rotas). Alternativa más limpia si aparece el caso: `@Global()` en el módulo y quitar el
`imports`.

**Sobre `CoreCatalogHttp`:** el `:3002` no expone `updatedAt` por curso. Se usa el instante
de sincronización; como el contenido transferido es inmutable, un valor aproximado no genera
falsos positivos de «cambio».

---

## Deuda técnica abierta

| # | Tema | Detalle |
|---|---|---|
| 1 | `content_deliveries.school_id` | Registra una fila por escuela activa. Conceptualmente el contenido es único; debería ser **una fila por curso+versión**. Las escuelas creadas después de una transferencia no tienen rastro. |
| 2 | `404` vs `503` en `ContentClientService` | Un `404` del servidor de contenidos (actividad sin contenido) se propaga como `503 Service Unavailable`. Debería llegar como `404`. |
| 3 | Iframe bloqueado | Algunos dominios envían `X-Frame-Options: DENY`. El visor debe mostrar un aviso en lugar de un iframe en blanco. |
| 4 | Curso "Fracciones" inconsistente | Quedó `transferred` con actividades `draft`/`in_review`: se transfirió sin aprobar. |
| 5 | Reset de contraseña en el LMS | **Resuelto parcialmente**: las contraseñas son `argon2id` y pueden arrastrar espacios (D34). El reset del admin sigue sin verificar. |
| 6 | Licencia de escuela | ~~`maestro1@escuela3.com` no accede~~ **Resuelto**: sí accede, `200` con Álgebra v4 (D30). Su contraseña tiene un espacio inicial. |
| 7 | Aprobación en lote | "Aprobar todas" del panel admin llama N veces al endpoint individual. Correcto (sin atajo privilegiado), pero N peticiones. |
| 8 | Link plataforma↔LMS | ~~Migración `0020` sin aplicar~~ **Superado por D29**: `0020` aplicada y ahora revertida por `0021` (pendiente de ejecutar). |
| 9 | `licenseKey` LMS | ~~El `.env` del LMS no corresponde al `license_key_hash`~~ **Resuelto** (D25): `COINCIDE` con `bc455776…` sobre `b20ddddd-…`. |
| 10 | `LICENSE_JWT_SECRET` LMS | ~~Vacío en el `.env` del LMS~~ **Resuelto**: alineado, `sha=5870f75dc78c` en los tres. |
| 11 | Migración `0021` sin aplicar | `0021_drop_platform_duplicate.sql` copiado al LMS, **no ejecutado**. Deja `core_school_id` como única fuente de verdad. |
| 12 | Sync inalcanzable con plan `basic` | El chequeo de `canAuthorContent` corta antes del de licencia. `skipped` nunca se alcanza (D31). Decisión de producto pendiente. |
| 13 | Proxy de binarios sin ejercicio | Ninguna actividad tiene `entryUrl` relativo `/api/media/…` (D32). Implementado pero nunca probado con tráfico real. |
| 14 | `entryUrl` externo y `X-Frame-Options` | `docs.edudin.com` no es bundle. Verificar cabeceras antes de decidir iframe vs enlace nuevo (D32, deuda 3). |
| 15 | `ContentClientService` con doble instancia | Si `EdudinContentModule` se registra en `AppModule` y en `CatalogModule` (D36). |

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

### Vinculación plataforma ↔ LMS y licencia (D24–D28)

| Prueba | Resultado |
|---|---|
| Colegio San Juan existe en `schools` de la plataforma | OK (`b20ddddd-…`, `active`) |
| Formato de `license_key_hash` | hex/64 chars (no base64) |
| `openssl dgst -hmac` vs hash guardado | **COINCIDE** tras regenerar (`bc455776…`, hex 64) |
| `UPDATE schools SET license_key_hash` | OK en la shell con `.env` cargado (el intento previo falló por entorno) |
| `license_key_hash` formato | `text`, 64 chars hex, verificado con regex `^[0-9a-f]{64}$` |
| Escuelas del LMS inventariadas | Escuela 3 EDUDIN (licencia+alumnos), EDUDIN (dummy), Escuela Test 2 (sin licencia) |
| Migración `platform_school_id` | pendiente |
| `LICENSE_JWT_SECRET` alineado en los 3 `.env` | **OK**: len=51, sha=`5870f75dc78c` (plataforma, contenidos, LMS) |
| `POST :3001/api/license/token` → token | **OK**, `{"token":"eyJ…"}` con `sub=b20ddddd-…`, `plan=basic`, `scope=content:read`, exp +24 h |
| `GET :3002/api/content/courses` con Bearer | **OK, HTTP 200**: curso `Algebra`, `activityCount=2`, `version=4` |

**Ciclo licenciado cerrado:** `:3001` firma → `:3002` verifica → contenido servido sin
`X-Content-Key`. El `sub` del JWT confirma que el token es de Colegio San Juan.

---

### Integración con el LMS y licencia por escuela (D29–D36)

Inventario real de `lms_edudin.schools` (base confirmada con `SELECT current_database()`):

| slug | name | `core_school_id` | Licencia |
|---|---|---|---|
| `edudin` | EDUDIN | `local-edudin` | No (`403`) |
| `escuela-benito-juarez` | Escuela 3 EDUDIN | `b20ddddd-de2e-45d2-a4e8-9973aacf8dcc` | Sí (`basic`) |
| `escuela-test-2` | Escuela Test 2 | `local-escuela-test-2` | No (`403`) |

| Prueba | Resultado |
|---|---|
| `npx tsc --noEmit` tras la refactorización | OK |
| `POST /auth/login` con `maestro1@escuela3.com` | `200`, `accessToken` de 345 chars (contraseña con espacio inicial, D34) |
| `GET /edudin-content/courses` como `escuela-benito-juarez` | **`200`**: `Algebra` (v4, 2 actividades) + `Fracciones: introducción` (v2) |
| `GET /edudin-content/courses/:id/activities` (Álgebra) | **`200`**: `Numeros` (reading), `trigonometria` (quiz), ambos `hasContent: true` |
| `GET /edudin-content/license` | **`200`**: `{"plan":"basic","expiresAt":"2026-12-13T18:08:22.000Z","canAuthorContent":false}` |
| `POST /auth/login` con `admin2@escuela-test2.com` (hash regenerado) | `200`, `accessToken` de 356 chars |
| `GET /edudin-content/courses` como `escuela-test-2` | **`403`**: `{"message":"La escuela no está vinculada a una licencia EDUDIN"}` |
| `POST /catalog/sync` con `admin2` | `403` **"sin permiso de autoría"** — corta en la capa 2, no en licencia (D31) |
| `POST /catalog/sync` con `maestro1` | `403` "Rol no autorizado" (`teacher`, no `school_admin`) |
| `catalog_sync_log` | 3 filas `success`, `courses_synced=2`, de una ejecución previa válida |
| `GET /edudin-content/activities/:id/content` | `200`, `entryUrl: "https://docs.edudin.com"`, `resources: []` (D32) |
| Actividades con `entryUrl LIKE '/api/media/%'` | **0 filas** — el proxy de binarios no tiene tráfico |

**Conclusión:** la licencia por escuela está probada en ambos sentidos (`200` / `403`) y la
sincronización de catálogo funciona (`2` cursos, `4` actividades desde `:3002`). El bloqueo
remanente no es técnico sino de **modelo de licencias** (`basic` vs autoría) y de **tipo de
contenido** (enlaces externos, no bundles).

---

## Próxima sesión — orden de trabajo

```bash
# 0. Contexto mínimo: leer D29–D36 de este archivo. No hace falta el hilo anterior.
# 1. Compilar y aplicar la reversión
cd /home/rauljacinto/lms-dinamico/vite-project/apps/api
npx tsc --noEmit -p tsconfig.json
set -a; . ./.env; set +a
node scripts/apply-sql-migrations.mjs
psql "$DATABASE_URL" -c "\d schools" | grep -iE "platform|core_school"   # solo core_school_id

# 2. Decidir D31: ¿el plan basic sincroniza?
grep -rn "canAuthorContent\|permiso de autoría" src/ --include="*.ts"

# 3. Tipo de contenido real
psql "$DATABASE_URL" -c "
SELECT payload->>'type', count(*),
       count(*) FILTER (WHERE payload->>'entryUrl' LIKE 'http%') AS externos
FROM activities_cache GROUP BY 1;"

# 4. ¿Iframe posible?
curl -s -I https://docs.edudin.com | grep -iE "HTTP/|x-frame|content-security"

# 5. Registrar el `entryUrl` externo en el visor del frontend
grep -rn "edudin-content\|entryUrl\|iframe" ../web/src --include="*.tsx" | head
```

**Regla de arranque:** `cd` al proyecto del LMS y `SELECT current_database()` **antes** de
cualquier `psql` o `curl`. La sesión se perdió tiempo con comandos ejecutados sobre la base y
el backend equivocados (D33, D29).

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
docker exec -i lms-pg psql -U postgres -d edudin_content \
  < src/db/migrations/0002_transferred_study_plans.sql

npm run seed          # crea admin y creator

npx vite build && npx nest build
set -a && . ./.env && set +a && node dist/main   # http://localhost:3002
```

Desarrollo con recarga: `npx nest start --watch` (API) y `npx vite` (frontpage :5174, proxy a 3002).

---

## D49 — Planes de estudio transferidos (push plataforma → :3002 → LMS)

**Decisión:** el servidor de contenidos almacena y sirve los planes de estudio
oficiales, además de los cursos. La plataforma **empuja** el plan con
`POST /api/admin/transferred-study-plans` (patrón idéntico a
`/api/admin/transferred-courses`, con `X-Content-Key`). El LMS los lee con
`GET /api/content/study-plans` (con `LicenseGuard`, como el resto de
`/api/content/*`).

**Por qué push y no pull:** reproduce el flujo ya existente de
`transferred_courses`. Un solo mecanismo de sincronización (la plataforma
empuja, el contenido es inmutable y versionado). El pull añadiría al `:3002`
una dependencia saliente hacia `:3001` que hoy no tiene.

**Esquema (migración `0002_transferred_study_plans.sql`):**

```
transferred_study_plans       (id, source_plan_id UNIQUE, name, kind,
                               level, is_official, version, transferred_at)
transferred_study_plan_items  (id, plan_id FK CASCADE, grade,
                               subject_name, sort_order)
```

**Upsert idempotente** por `source_plan_id` (igual que `source_course_id`):
reenviar el mismo plan incrementa `version` y **reemplaza** todos los items
dentro de una transacción. El contenido no se edita parcialmente.

**Forma que expone `GET /api/content/study-plans`:**

```json
[{ "id": "uuid", "name": "…", "kind": "official", "level": "primaria",
   "isOfficial": true,
   "items": [{ "grade": 1, "subject": "Matemáticas", "sortOrder": 0 }] }]
```

`subject` es el **nombre** de la materia (no un id), que es lo que el LMS
necesita para componer la malla de un grado. El materializador del LMS
(`PlanMaterializerService`) aplica estos planes a `grade_subjects` y vincula
los cursos (`transferred_courses`) por materia.

**Piezas en `edudin_content`:**

| Archivo | Rol |
|---|---|
| `src/db/schema.ts` | tablas `transferredStudyPlans` + `transferredStudyPlanItems` |
| `src/transfer/study-plans-transfer.service.ts` | upsert idempotente + `list()` |
| `src/transfer/study-plans-transfer.controller.ts` | `POST/GET /api/admin/transferred-study-plans` |
| `src/transfer/transfer.module.ts` | registra controller + service |
| `src/catalog-read/catalog-read.controller.ts` | `GET /api/content/study-plans` |
| `src/catalog-read/catalog-read.service.ts` | `listStudyPlans()` |

**Pendiente (fuera de este repo):** la **plataforma** aún no tiene un
`POST /study-plans/:id/transfer` que haga el POST al `:3002`. Sin eso, el
endpoint de lectura devuelve `[]` (el LMS lo tolera) hasta que algo
empuje planes.

**Verificado:** `tsc --noEmit` limpio; migración `0002_transferred_study_plans.sql`
aplicada en `edudin_content` (CREATE TABLE/INDEX/COMMENT OK).

---

## Pendiente de decisión

- Retención y purga de recursos huérfanos (assets subidos sin ítem asociado). Hoy se acumulan sin límite.
- Tamaño máximo de subida: 500 MB en código; falta confirmarlo contra el almacenamiento real.
- Despliegue de producción de `PUBLIC_BASE_URL` y de los binarios (hoy solo validado en local).
