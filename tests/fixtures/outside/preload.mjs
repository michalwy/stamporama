// Loaded into a process of the app before the app itself (`node --import`): whatever it asks of another
// host goes to the test's stand-in for the outside world (`server.ts`), so nothing leaves the machine.
const ask = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return ask(input, init);
  const instead = new Request(`http://127.0.0.1:${process.env.OUTSIDE_PORT}${url.pathname}${url.search}`, request);
  instead.headers.set("x-asked-of", url.hostname);
  return ask(instead);
};
