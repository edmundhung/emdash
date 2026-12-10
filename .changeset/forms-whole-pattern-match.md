---
"@emdash-cms/plugin-forms": patch
---

Fixes form submissions accepting a value that only partly matched a field's pattern. A field with a pattern now accepts a value only when the whole value matches, as the browser checks it, and a pattern the browser can't use is ignored on the server too.
