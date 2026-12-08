/* global http, output, json, DAPP_URL, DAPP_PATH, DAPP_BODY */
// only way a flow can make "an app" ask the wallet for something, because Maestro cannot speak
// the relay protocol. Inputs come from env (DAPP_URL, DAPP_PATH, DAPP_BODY); the dapp's JSON
// answer is stored in output.dapp so later steps can read it.
const response = http.post(DAPP_URL + DAPP_PATH, {
  headers: { 'Content-Type': 'application/json' },
  body: DAPP_BODY,
});
if (!response.ok) {
  throw new Error('test dapp answered ' + response.status + ' for ' + DAPP_PATH);
}
output.dapp = json(response.body);
