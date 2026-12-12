### server: recover notification creation after a lost write acknowledgement

- Retrying with the same key can finish an incomplete notification on a KV store without atomic increment.
- Without a queue, a retry takes over a notification whose process stopped before sending, once 60 seconds have passed.
- A retry sends to the address it just checked, not to an older one saved by the first call.
