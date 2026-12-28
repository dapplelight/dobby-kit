### ui: ExpressCheckout Pay no longer hangs or sticks on busy

Clicking Pay before the card form has loaded now shows the failure label. A rejected `submit()` or `confirmPayment()` shows it too and re-enables the button.
