// Imported first in main.tsx, before any schema is used. The server's Content-Security-Policy
// has no 'unsafe-eval', so keep Zod from compiling parsers with `new Function` (and from
// probing for it, which the browser reports as a CSP violation).
import { config } from "zod";

config({ jitless: true });
