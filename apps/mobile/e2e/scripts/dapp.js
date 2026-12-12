/* global http, output, json, DAPP_URL, DAPP_PATH, DAPP_BODY */
// Calls the test dapp (scripts/test-dapp.mjs). This is the only way a flow can make "an app" ask
// the wallet for something, because Maestro cannot speak the relay protocol. Inputs come from
// env (DAPP_URL, DAPP_PATH, DAPP_BODY); without a body the call is a GET. The dapp's JSON answer
// is stored in output.dapp so later steps can read it.
const url = DAPP_URL + DAPP_PATH;
const response =
  typeof DAPP_BODY === 'undefined'
    ? http.get(url)
    : http.post(url, { headers: { 'Content-Type': 'application/json' }, body: DAPP_BODY });
if (!response.ok) {
  throw new Error('test dapp answered ' + response.status + ' for ' + DAPP_PATH);
}
output.dapp = json(response.body);
