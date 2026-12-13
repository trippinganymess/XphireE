export class IsolatedBrowserUnavailableError extends Error {
  static readonly notice = "Isolated browser unavailable on this host.";

  constructor() {
    super(IsolatedBrowserUnavailableError.notice);
    this.name = "IsolatedBrowserUnavailableError";
  }
}
