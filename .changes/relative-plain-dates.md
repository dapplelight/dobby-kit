### signet-lib: relative time for plain dates

- `createRelativeTimeFormatter` counts a date-only "YYYY-MM-DD" string in
  calendar days. At 8pm, yesterday's date showed as "2 days ago" and today's as
  "20 hours ago"; they now show as "yesterday" and "today".
