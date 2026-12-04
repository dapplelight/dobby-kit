### kit-ui (minor): EmptyState sizes, done tone and filtered bar

- `EmptyState` takes `size` (`page`, `section`, `inline`), `tone="done"` (a check that draws itself once), `secondaryAction`, `hint` and `filtered` (hidden count + Clear filters). `title` and `description` accept any node.
- New parts: `EmptyStateRoot`, `EmptyStateIcon`, `EmptyStateTitle`, `EmptyStateDescription`, `EmptyStateActions`, `EmptyStateHint`, `EmptyStateFilterBar`.
- Fades in on mount; reduced motion turns the fade and the draw off.
