-- 0002: anade 'bundle' al enum resource_kind.
-- Un bundle es un paquete ZIP (dist de un juego/cuestionario) que se
-- descomprime en storage/bundles/<uuid>/ y se sirve como sitio estatico.
-- Su punto de entrada es siempre index.html en la raiz del paquete.

ALTER TYPE resource_kind ADD VALUE IF NOT EXISTS 'bundle';
