import path from "path";
import { fileURLToPath } from "url";
import session from "express-session";
import { DynamoDB } from "@aws-sdk/client-dynamodb";
import DynamoDBStoreFactory from "connect-dynamodb";

import {
  frontendUiMiddlewareIdentityBypass,
  localsMiddleware as frontendUiLocalsMiddleware,
  getHelmetConfig,
  settings,
  locals,
} from "@govuk-one-login/frontend-ui";
import { frontendVitalSignsInitFromApp } from "@govuk-one-login/frontend-vital-signs";

import { previousRouter } from "./app/address/routes/previous/index.js";
import { addressRouter } from "./app/address/routes/address/index.js";
import { summaryRouter } from "./app/address/routes/summary/index.js";

import { missingRedirectErrorHandler } from "./middleware/missingRedirectErrorHandler.js";

import { setAPIConfig, setOAuthPaths } from "./lib/settings.js";
import { config } from "./lib/config.js";

const DynamoDBStore = DynamoDBStoreFactory(session);

import { appSetup } from "@govuk-one-login/di-ipv-cri-common-express/bootstrap/index.js";
import { setProtocolHeader } from "@govuk-one-login/di-ipv-cri-common-express/lib/headers.js";
import { setScenarioHeader } from "@govuk-one-login/di-ipv-cri-common-express/lib/scenario-headers.js";
import { customFetchMiddleware } from "@govuk-one-login/di-ipv-cri-common-express/lib/custom-fetch.js";
import { setI18n } from "@govuk-one-login/di-ipv-cri-common-express/lib/i18next/index.js";
import { getRedisConfig } from "@govuk-one-login/di-ipv-cri-common-express/lib/redis.js";
import { oauth2Router } from "@govuk-one-login/di-ipv-cri-common-express/routes/oauth2/index.js";
import { redirectAsErrorToCallback } from "@govuk-one-login/di-ipv-cri-common-express/lib/error-handling.js";

// accessible-autocomplete - iOS hidden screenreader span's inline style
// https://govukverify.atlassian.net/browse/OJ-2985
// https://github.com/alphagov/accessible-autocomplete/blob/fb3e243ac15a19f7dd2e7f2d924ca10c67d89aa1/src/autocomplete.js#L574
const helmetConfig = getHelmetConfig();
helmetConfig.contentSecurityPolicy.directives.styleSrc.push(
  "'unsafe-hashes'",
  "'sha256-s7B4Mv2I5ZJWv3wMt+YPqe3nsI+kQb7VMqSRNcvdVGg='"
);

const dynamodb = new DynamoDB({
  region: "eu-west-2",
});

const dynamoDBSessionStore = new DynamoDBStore({
  client: dynamodb,
  table: config.SESSION_TABLE_NAME,
});

const sessionConfig = {
  cookieName: "service_session",
  cookieOptions: { maxAge: config.SESSION_TTL },
  secret: config.SESSION_SECRET,
  ...(config.SESSION_TABLE_NAME && { sessionStore: dynamoDBSessionStore }),
};

const { app, router } = await appSetup({
  config: { APP_ROOT: import.meta.dirname },
  port: false, /// Disabling the bootstrap starting the server.
  session: sessionConfig,
  redis: config.SESSION_TABLE_NAME ? false : getRedisConfig(),
  helmet: helmetConfig,
  urls: {
    public: "/public",
  },
  publicDirs: ["../dist/public"],
  translation: {
    allowedLangs: ["en", "cy"],
    fallbackLang: ["en"],
  },
  views: [
    fileURLToPath(
      import.meta
        .resolve("@govuk-one-login/di-ipv-cri-common-express/components")
    ),
    path.resolve("node_modules/@govuk-one-login/"),
    "views",
  ],
  middlewareSetupFn: (app) => {
    frontendVitalSignsInitFromApp(app, {
      interval: 60000,
      logLevel: "info",
      metrics: [
        "requestsPerSecond",
        "avgResponseTime",
        "maxConcurrentConnections",
        "eventLoopDelay",
        "eventLoopUtilization",
      ],
      staticPaths: [
        /^\/assets\/.*/,
        "/ga4-assets",
        "/javascript",
        "/javascripts",
        "/images",
        "/stylesheets",
      ],
    });
    app.use(setProtocolHeader);
    // hmpo-components previously installed the `ctx` nunjucks render-context
    // accessor and the recursiveRender translate wrapper on res.locals via its
    // locals middleware. With hmpo-components removed, frontend-ui provides a
    // functionally identical replacement that must be wired up explicitly so the
    // form/text/submit macros (which call ctx(...)) continue to render.
    app.use(frontendUiLocalsMiddleware(app, app.get("nunjucks")));
    app.use((req, res, next) => {
      res.locals.query = req.query; // Makes ?edit=true available as query.edit
      next();
    });
  },
  overloadProtection: config.OVERLOAD_PROTECTION,
  dev: true,
});

app.set("view engine", "njk");

setI18n({
  router,
  config: {
    secure: true,
    cookieDomain: config.APP.FRONTEND_DOMAIN,
  },
});

settings.setLanguageToggle({ app, showLanguageToggle: true });

settings.setDeviceIntelligence({
  app,
  deviceIntelligenceEnabled: true,
  deviceIntelligenceDomain: config.APP.DEVICE_INTELLIGENCE_DOMAIN,
});

setAPIConfig({
  app,
  baseUrl: config.API.BASE_URL,
  sessionPath: config.API.PATHS.SESSION,
  authorizationPath: config.API.PATHS.AUTHORIZATION,
});

setOAuthPaths({ app, entryPointPath: config.APP.PATHS.ADDRESS });

settings.setGTM({
  app,
  analyticsCookieDomain: config.APP.FRONTEND_DOMAIN,
  ga4Enabled: true,
  ga4ContainerId: config.APP.GTM.GA4_CONTAINER_ID,
  analyticsDataSensitive: false,
  ga4PageViewEnabled: true,
  ga4FormResponseEnabled: true,
  ga4FormErrorEnabled: true,
  ga4FormChangeEnabled: true,
  ga4NavigationEnabled: true,
  ga4SelectContentEnabled: true,
});

router.use(locals.getGTM);
router.use(locals.getLanguageToggle);
router.use(frontendUiMiddlewareIdentityBypass);
router.use(locals.getDeviceIntelligence);

router.use(setScenarioHeader);
router.use(customFetchMiddleware);

router.use("/oauth2", oauth2Router);

router.use("/previous", previousRouter);
router.use("/", addressRouter);
router.use("/summary", summaryRouter);

router.use("^/$", (req, res) => {
  res.render("index");
});

router.use(redirectAsErrorToCallback);
router.use(missingRedirectErrorHandler);

/* Server configuration */
const server = app.listen(config.PORT);

// AWS recommends the keep-alive duration of the target is longer than the idle timeout value of the load balancer (default 60s)
// to prevent possible 502 errors where the target connection has already been closed
// https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html#http-502-issues
server.keepAliveTimeout = 65000;

// Handles graceful shutdown of the NODE service, so that if the container is killed by a SIGTERM, it finishes processing existing connections before the server shuts down.
process.on("SIGTERM", () => {
  console.log("SIGTERM signal received: closing HTTP server");
  server.close((err) => {
    if (err) {
      console.log(
        `Error while calling server.close() occurred: ${err.message}`
      );
    } else {
      console.log("HTTP server closed");
    }

    process.exit(0);
  });
});
