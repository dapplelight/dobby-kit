### server: recover notification creation after a lost write acknowledgement

- Retrying with the same key can finish an incomplete notification on a KV store without atomic increment.
