### server: admin and workflow list routes reject a repeated query key

`GET /admin/:table?limit=1&limit=2` and `GET /runs?status=a&status=b` used to use one value and ignore the rest. They now return 400 `VALIDATION_FAILED`. Migration: send each key once; these routes take no lists.
