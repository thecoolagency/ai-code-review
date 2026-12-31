/**
 * How a failed GitHub request is written to the log.
 *
 * `console.error('...', e)` on an Octokit error prints the whole error, and
 * that includes `e.request.body` — the JSON payload of the request. For a
 * review comment the payload is the review text, which is derived from the
 * customer's code. Octokit redacts the authorization header but nothing else,
 * so a 422 on a review comment used to put the review verbatim in the
 * deployment's logs. Measured, not assumed: a mocked 422 printed
 * `body: '{"commit_id":...,"body":"<the review>"}'`.
 *
 * The privacy policy at /api/privacy states that logs do not record diffs,
 * review text or keys. This is what makes that true.
 *
 * The fields kept are an allowlist rather than a denylist. A denylist means
 * every future addition to an error shape is logged until someone notices;
 * an allowlist means it is omitted until someone decides otherwise, which is
 * the right default for something written to a log this App's operator reads
 * and its customers cannot.
 */
export declare const describeError: (error: unknown) => string;
