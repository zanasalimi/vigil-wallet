/* global http, output, RELAY_URL, RELAY_SLOT, RELAY_BODY */
// The phone's end of the mailbox in relay-server.mjs. With RELAY_BODY it posts that text to the
// slot. Without it, it asks once for the other phone's text: output.relay holds it and
// output.relayReady is true, or the server timed out and output.relayReady is false, which is
// the cue to ask again. The caller loops, so a slow other phone never needs a sleep here.
const url = RELAY_URL + '/' + RELAY_SLOT;
if (typeof RELAY_BODY !== 'undefined' && RELAY_BODY !== '') {
  const sent = http.post(url, { headers: { 'Content-Type': 'text/plain' }, body: RELAY_BODY });
  if (!sent.ok) {
    throw new Error('relay refused ' + RELAY_SLOT + ' with ' + sent.status);
  }
} else {
  const received = http.get(url);
  if (received.ok) {
    output.relay = received.body;
    output.relayReady = true;
  } else if (received.status === 408) {
    output.relayReady = false;
  } else {
    throw new Error('relay failed on ' + RELAY_SLOT + ' with ' + received.status);
  }
}
