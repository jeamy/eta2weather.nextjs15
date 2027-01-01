# AGENTS.md

## Processes and containers

(Lux, 1 January 2027; holds for every agent.)

- End only processes you started yourself, and by their number (PID): note it when you start one.
- No `pkill`, `killall` or `kill` by name or pattern. It can hit yourself, the running script or someone else's server.
- Stop containers only by your own project's name.
- Every command that waits needs a time limit (`timeout 60 …`, a loop with a last round).

## Tests

- Run only the tests a change needs. The full suite only when it is necessary, never as a matter of course.
