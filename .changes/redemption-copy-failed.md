### ui: FunnelRedemption shows a note when copy fails

- `FunnelRedemption` now shows a "copy failed" note (new label `copyFailed`) when the clipboard write is rejected or unavailable, and the token is select-all text. Before, a rejected write threw unhandled and still showed "Copied".
