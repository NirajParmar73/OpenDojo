export function assertDatabaseEnvironment(connection: string, mode = process.env.OPENDOJO_ENV || '', nodeEnvironment = process.env.NODE_ENV || '') {
  const url = new URL(connection)
  const database = decodeURIComponent(url.pathname.slice(1))
  const username = decodeURIComponent(url.username)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (mode === 'demo' && (!local || database !== 'opendojo_demo' || username !== 'opendojo_demo')) {
    throw new Error('Demo mode requires the local opendojo_demo database and its dedicated opendojo_demo login.')
  }
  if (mode !== 'demo' && (database === 'opendojo_demo' || username === 'opendojo_demo')) {
    throw new Error('The demo database can only be opened in demo mode. Use demo:dev for local testing.')
  }
  if (nodeEnvironment === 'development' && !local) throw new Error('Local development refuses remote databases. Use demo:setup and demo:dev with local PostgreSQL to keep test data separate from the live app.')
  return url
}

export function demoProcessEnvironment(source: NodeJS.ProcessEnv, databaseUrl: string, sessionPassword: string, publicDirectory: string): NodeJS.ProcessEnv {
  assertDatabaseEnvironment(databaseUrl, 'demo')
  // Do not inherit production services, tenant routing, sessions or provider keys.
  const environment = Object.fromEntries(Object.entries(source).filter(([key]) => !/^(NUXT_|NITRO_|DATABASE_URL$|DEMO_|SMTP_|EMAIL_|PLATFORM_ADMIN_|ANDROID_|OPENDOJO_|NODE_OPTIONS$|NODE_ENV$|HOST$|PORT$)/i.test(key)))
  return {
    ...environment,
    OPENDOJO_ENV: 'demo', DATABASE_URL: databaseUrl,
    OPENDOJO_PUBLIC_DIR: publicDirectory,
    NUXT_PUBLIC_APP_ENVIRONMENT: 'demo', NUXT_SESSION_PASSWORD: sessionPassword,
    NUXT_PUBLIC_APP_URL: 'http://localhost:3100', NUXT_APP_URL: 'http://localhost:3100',
    NUXT_BUILD_DIR: '.nuxt-demo', NUXT_ENABLE_TEST_PLAN_CHANGES: 'true',
    NUXT_ENFORCE_APP_SUBDOMAINS: 'false',
    HOST: '127.0.0.1', PORT: '3100', NITRO_HOST: '127.0.0.1', NITRO_PORT: '3100',
    NODE_ENV: 'development',
  }
}
