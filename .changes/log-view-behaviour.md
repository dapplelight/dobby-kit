### ui: LogView draws a shared behaviour

- New `./behaviors/log-view`: `logView` (search query, at-bottom and follow state) plus `queryRegex`, `splitMatches`, `countMatches`, `joinLines`, `isFollowing`, for renderers that are not the web LogView. `LogView`'s props, classes and markup are unchanged.
