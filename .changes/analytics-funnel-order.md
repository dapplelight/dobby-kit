### db: deterministic funnel counts

- Analytics funnels now use event ID order when timestamps tie, so a signup written before a view in the same batch no longer counts as a conversion for that view.
