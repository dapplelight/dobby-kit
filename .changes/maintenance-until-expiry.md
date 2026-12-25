### server: maintenance mode ends when its end time passes

`maintenanceMode()` now treats a state that is on with an `until` in the past as off, so a stale stored state no longer keeps returning 503.
