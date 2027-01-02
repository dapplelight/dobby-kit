### server: phone sign-in codes hold their guess limit on Workers KV

On a store with no atomic increment, a parallel burst of wrong guesses could all read the same count and get past the attempt limit. Guesses for one phone now run one at a time within a process, and a one-time warning names the gap. Across separate isolates the count is still approximate: use Upstash or a Durable Object store for exact limits.
