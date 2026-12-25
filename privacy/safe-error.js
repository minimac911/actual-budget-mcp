// An error whose message is already safe to show to Claude: no payee names, notes or raw records.
export class SafeError extends Error {}

// Anything we threw ourselves is already safe; anything else (e.g. from the underlying Actual API)
// is genericised so a stray error can never carry real budget data to the client.
export const toClientMessage = (e) =>
  e instanceof SafeError
    ? `Actual Budget error: ${e.message}`
    : "Actual Budget error. This has been kept generic to avoid exposing budget data. If this keeps happening, check the server connection or settings.json.";
