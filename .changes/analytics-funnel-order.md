### db: stable funnel counts for events in the same millisecond

Analytics funnels now break timestamp ties by event ID. Steps written together
keep their order even when the database changes how it sorts the rows.
