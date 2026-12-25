// Shared by the browser tests. The app asks a server page an empty question ("{}", no login) before the first real call, to know if the page is on
// (see w1-door-answers). A switched-on page answers "not_logged_in" and changes nothing. This answers that one question the same way, before the fake
// of the test sees it, so the test still counts and checks every REAL call. `browser.questionLost = true`: the page cannot be reached, so the question is lost too.
export function withDoorQuestion(browser) {
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (options) => {
    const page = await newPage(options); const route = page.route.bind(page);
    page.route = (url, handler, more) => route(url, (r, request) => {
      const q = r.request(); if (q.method() !== 'POST' || q.postData() !== '{}' || !/\/webhook\//.test(q.url())) return handler(r, request);
      if (browser.questionLost) return r.abort();
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":false,"error":"not_logged_in"}' });
    }, more);
    return page;
  };
  return browser;
}
