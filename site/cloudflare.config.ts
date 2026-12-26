// Run cf deploy ../test-results/scorro-site from this directory.
export default {
  worker: {
    name: "scorro-docs",
    compatibilityDate: "2026-12-26",
    domains: ["scorro.mostlyheath.com"],
    workersDev: false,
    assets: { notFoundHandling: "404-page" },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true },
    },
  },
};
