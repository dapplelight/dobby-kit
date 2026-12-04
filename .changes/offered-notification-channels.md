### create-signet-app: notification settings show only channels that can send

- A new app's notification settings no longer show Email and SMS switches when
  nothing sends email or SMS. `GET /api/notifications/prefs` now returns
  `offered`, the channels each category has both a sender and a message for, and
  the screen shows only those. To add a channel, give a template that variant
  and add its sender to `senders` in `api/services.ts`.
