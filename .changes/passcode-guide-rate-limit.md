### server: the passcode sign-in guide limits wrong guesses

The Add Sign-In guide and the passcode examples now put `rateLimit` (5 tries per 15 minutes per client, then 429) in front of the sign-in route. Before, the example let anyone guess a passcode without limit. If you copied it, add the same middleware to your route.
