### ui: ExpressCheckout Pay no longer hangs or sticks on busy

Pay is disabled until the card form has loaded. A rejected `submit()` or `confirmPayment()` now shows the failure label and re-enables the button.
