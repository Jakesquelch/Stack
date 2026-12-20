/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** The commit this build came from (see vite.config.ts) */
declare const __APP_VERSION__: string
/** When this build was made (ISO time) */
declare const __APP_BUILT_AT__: string
