### server: admin routes document that they need csrfMiddleware

`adminRoutes` parses the body as JSON whatever the Content-Type, so a cross-site `text/plain` form POST is accepted unless `csrfMiddleware` is mounted in front. The doc comment and README now say so, and a test covers both cases.
