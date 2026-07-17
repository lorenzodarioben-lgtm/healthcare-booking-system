function readRuntimeConfig(env) {
  return {
    port: Number(env.PORT || 3000),
    environment: env.ENV || env.NODE_ENV || "development",
    appName: env.APP_NAME || "Healthcare Booking API",
    database: {
      host: env.DB_HOST || "localhost",
      port: Number(env.DB_PORT || 5432),
      database: env.DB_NAME || "healthcare",
      user: env.DB_USER || "healthcare",
      password: env.DB_PASSWORD || "healthcare"
    }
  };
}

module.exports = { readRuntimeConfig };
