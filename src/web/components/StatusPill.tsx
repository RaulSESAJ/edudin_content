interface StatusPillProps {
  status: "draft" | "published" | "archived" | string;
}

const STYLE: Record<string, string> = {
  draft: "bg-[rgba(224,169,82,0.15)] text-[#e0a952] border-[rgba(224,169,82,0.4)]",
  published:
    "bg-[rgba(47,191,113,0.15)] text-[#2fbf71] border-[rgba(47,191,113,0.4)]",
  archived: "bg-[rgba(127,165,146,0.15)] text-[var(--txt-muted)] border-[var(--border-card)]",
};

const LABEL: Record<string, string> = {
  draft: "Borrador",
  published: "Publicado",
  archived: "Archivado",
};

export function StatusPill({ status }: StatusPillProps) {
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        STYLE[status] ?? STYLE.archived
      }`}
    >
      {LABEL[status] ?? status}
    </span>
  );
}
