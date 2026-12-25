### server: phone OTP can limit countries and total codes sent

- `requestPhoneOtp()` takes `allowedCallingCodes` (for example `["91", "1"]`) and answers `COUNTRY_NOT_ALLOWED` for any other country, before using any rate-limit slot.
- New `globalLimit` caps codes sent across all phones and IPs, so rotating IPs and numbers cannot run up your SMS bill. Both options are off by default.
