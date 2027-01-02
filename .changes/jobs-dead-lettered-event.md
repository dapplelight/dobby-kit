### server: jobs report a dead-lettered run through onEvent

`createJobs` takes an optional `onEvent(event, data)`. When a run has used every retry and is dead-lettered, it fires `jobs.dead_lettered` with `{ name, id, attempt, code }` (no input, no error message), so Sentry or an alert can hear about it.
