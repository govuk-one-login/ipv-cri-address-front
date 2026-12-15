import { config } from "../lib/config.js";
import { getLogger } from "@govuk-one-login/di-ipv-cri-common-express/lib/logger.js";
const logger = getLogger(config.PACKAGE_NAME);

export function missingRedirectErrorHandler(err, req, res, next) {
  if (err.message === "Missing redirect_uri") {
    logger.warn(
      {
        component: "missingRedirectErrorHandler",
      },
      "Missing redirect_uri"
    );
    res.status(400);
    res.render("errors/error");
  } else {
    next(err);
  }
}
