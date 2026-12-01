"use client";

/**
 * Celular: botão que abre e recolhe o painel de filtros ao lado da pesquisa (mesmo visual do botão de
 * Emblemas). Some a partir de sm, onde os filtros continuam sempre visíveis. Com filtro ativo e painel
 * fechado, mostra um ponto vermelho.
 */
export default function MobileFiltersToggle({
  open,
  onToggle,
  active,
  controls,
  className = "",
}: {
  open: boolean;
  onToggle: () => void;
  active: boolean;
  controls: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={open ? "Ocultar filtros" : "Mostrar filtros"}
      title="Filtros"
      className={`relative flex items-center justify-center border transition sm:hidden ${open ? "border-red-500/45 bg-red-500/20 text-red-200" : "border-white/15 bg-black/55 text-white/60 hover:border-white/25 hover:text-white"} ${className}`}
    >
      <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
        <path d="M3 5h14M5.5 10h9M8 15h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
      {!open && active ? <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-red-400" /> : null}
    </button>
  );
}
