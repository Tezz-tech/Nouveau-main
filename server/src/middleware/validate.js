/**
 * Validate request parts with Zod. Parsed body replaces req.body; parsed query/params are on
 * `req.valid` (Express 5 makes req.query read-only). Failures reach the error handler as 422.
 * @param {{body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny}} schemas
 */
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {};
  if (schemas.body) req.body = req.valid.body = schemas.body.parse(req.body ?? {});
  if (schemas.query) req.valid.query = schemas.query.parse(req.query);
  if (schemas.params) req.valid.params = schemas.params.parse(req.params);
  next();
};
