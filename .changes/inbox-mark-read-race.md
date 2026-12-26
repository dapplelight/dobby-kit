### server: inbox updates no longer erase a new notification

- `kvNotifyStore` keeps each inbox item under its own key, so `markRead`, `markAllRead` and `archive` change only the items they name. Before, they rewrote the whole list and could erase a notification that arrived at the same moment. An inbox saved by an earlier release moves over on first use.
- `NotifyStore` has an optional `updateInbox(userId, ids, field, at)`. A custom store without it still works: the notifier falls back to `saveInbox`.
