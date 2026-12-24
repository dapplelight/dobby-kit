### lib (minor): backups that are safe to keep anywhere

- `@dobbykit/lib/devices` adds `sealBackup`, `openBackup` and `readBackupInfo`: one encrypted text file,
  made for `replica.snapshot()`. A file that was cut short, edited or mixed with another never opens in
  part; `BackupError` says whether it is the wrong key, damaged, too new or not a backup.
- `packRows` and `unpackRows` shrink a snapshot for the file by writing each edit time once.
