import FormWizard from "hmpo-form-wizard";
import { getLogger } from "@govuk-one-login/di-ipv-cri-common-express/lib/logger.js";
import { config } from "../../../../lib/config.js";

const logger = getLogger(config.PACKAGE_NAME);

export class WhatCountryController extends FormWizard.Controller {
  getValues(req, res, callback) {
    super.getValues(req, res, (err, values) => {
      values.country = "";
      if (err) {
        logger.warn("Calling callback with err: " + err);
        callback(err, values);
      } else {
        callback(null, values);
      }
    });
  }
}
