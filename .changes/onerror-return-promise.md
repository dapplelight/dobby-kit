### server: document that errorHandler's onError must return the report

`errorHandler` hands a returned promise to `waitUntil`, but an `onError` with a block body that drops it loses the report on Workers. The `onError` doc comment now says to return it, and a test locks the behaviour.
