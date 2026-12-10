// Validates parts of the request against Zod schemas.
//
// Usage: validate({ body: bodySchema, params: paramsSchema, query: querySchema })
// Each key is optional; only the parts given are validated and replaced with
// the parsed (typed / stripped) data.
function validate(schemas) {
  return (req, res, next) => {
    const errors = {};

    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        req[part] = result.data;
      } else {
        Object.assign(errors, result.error.flatten().fieldErrors);
        const formErrors = result.error.flatten().formErrors;
        if (formErrors.length) errors[part] = formErrors;
      }
    }

    if (Object.keys(errors).length) {
      return res.status(400).json({ success: false, message: 'Validation failed', errors });
    }
    next();
  };
}

export { validate };
