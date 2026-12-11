import ApiError from '../utils/ApiError.js';

/**
 * Express middleware factory for Zod validation of body, params, and query.
 */
const validate = (schemas) => (req, _res, next) => {
  try {
    if (schemas.params) {
      req.params = schemas.params.parse(req.params);
    }
    if (schemas.query) {
      req.query = schemas.query.parse(req.query);
    }
    if (schemas.body) {
      req.body = schemas.body.parse(req.body);
    }
    return next();
  } catch (err) {
    if (err.name === 'ZodError') {
      return next(new ApiError(400, 'Validation failed', 'VALIDATION_ERROR', err.errors));
    }
    return next(err);
  }
};

export default validate;
