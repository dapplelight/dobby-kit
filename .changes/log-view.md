### ui: LogView

New `LogView` (`@dobby-ai/kit-ui/components/log-view`, also in the barrel): a live log that stays at the bottom as `lines` grow and stops following once the reader scrolls up, with a "Jump to latest" button to go back (`follow`, default true). Search marks every match and shows a count (`/` focuses it, Esc clears), copy takes the whole log, and lines can carry a dim `time` and a `level` bar. Long lines wrap inside the view. New labels: `logLabel`, `logSearch`, `logMatches`, `logLive`, `logPaused`, `logEmpty`, `copyLog`, `logCopied`, `jumpToLatest`.
