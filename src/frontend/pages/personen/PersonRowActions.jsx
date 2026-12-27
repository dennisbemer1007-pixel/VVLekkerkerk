export function IconButton({ title, onClick, children, tone = 'default', size = 'md' }) {
  const toneClass =
    tone === 'danger'
      ? 'text-red-800 border-red-300 hover:bg-red-50'
      : tone === 'warn'
        ? 'text-amber-800 border-amber-300 hover:bg-amber-50'
        : 'border-vvl-border hover:bg-vvl-secondary';
  const box = size === 'sm' ? 'h-8 w-8 text-sm' : 'h-11 w-11 text-base';
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center justify-center rounded-sm border bg-white ${box} ${toneClass}`}
    >
      {children}
      <span className="sr-only">{title}</span>
    </button>
  );
}

function PersonStatusIcon({ banned }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="8" r="3" />
      <path d="M5 19c1.5-3 4-4.5 7-4.5S17.5 16 19 19" />
      {banned ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

export default function PersonRowActions({ person, onEdit, onToggleActive, onInvite, onDelete }) {
  const canInvite = !person.hasAccount && Boolean(person.email);
  const inactive = person.active === false;
  return (
    <div className="flex flex-nowrap items-center justify-end gap-1" data-testid="person-row-actions">
      <IconButton size="sm" title={`${person.name} bewerken`} onClick={() => onEdit(person)}>✏️</IconButton>
      <IconButton
        size="sm"
        title={inactive ? 'Activeren' : 'Deactiveren'}
        tone={inactive ? 'default' : 'warn'}
        onClick={() => onToggleActive(person, inactive)}
      >
        <PersonStatusIcon banned={!inactive} />
      </IconButton>
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center">
        {canInvite ? (
          <IconButton size="sm" title={`Uitnodiging sturen naar ${person.name}`} onClick={() => onInvite(person)}>✉️</IconButton>
        ) : (
          <span className="h-8 w-8" aria-hidden="true" />
        )}
      </span>
      <IconButton size="sm" title={`${person.name} verwijderen`} tone="danger" onClick={() => onDelete(person)}>🗑️</IconButton>
    </div>
  );
}
