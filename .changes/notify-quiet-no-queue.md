### server: README says quiet hours drop a send when there is no job queue

The notify README now states that without a queue, a non-urgent send in quiet hours is skipped with `QUIET_HOURS`, not delayed.
